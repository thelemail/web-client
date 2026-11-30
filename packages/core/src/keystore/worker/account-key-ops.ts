/// <reference lib="webworker" />

import { planUids } from '$core/keys/uidPlan';
import * as openpgp from 'openpgp';
import { generateMailKey, lockKey } from '$core/keys/pgpKeys';
import { keyTransitionPayload, verifyKeyTransition } from '$core/directory/key-transition';
import { keyCreationDate } from '../opaque-params';
import type {
	AbandonKeyRotationArgs,
	CommitKeyRotationArgs,
	CommitKeyRotationResponse,
	GetPublicKeyArgs,
	GetPublicKeyResponse,
	ListAccountKeysArgs,
	ListAccountKeysResponse,
	LoadAccountKeysArgs,
	LoadAccountKeysResponse,
	PrepareKeyRotationArgs,
	PrepareKeyRotationResponse
} from '../protocol';
import type { VaultState, AccountKeyEntry } from './state';
import {
	PENDING_LOGIN_TTL_MS,
	vaults,
	pendingRotations,
	broadcast,
	fingerprintHexOf,
	hexToBytes,
	unlockAccountKey,
	persistAccountKeys,
	announceAccountKeys,
	makeCurrent
} from './state';
import { ALGO_MLDSA65_ED25519, type MailProfileId } from '../../keys/mailShapes';

export const MAX_ENDORSEMENTS = 16;

export async function handleGetAccountPublicKey(args: GetPublicKeyArgs): Promise<GetPublicKeyResponse> {
	const v = vaults.get(args.accountId);
	if (!v || args.aliasId) return { ok: false, code: 'locked' };
	const pub = v.privateKey.toPublic();
	return { ok: true, publicKeyArmored: pub.armor(), fingerprint: hexToBytes(fingerprintHexOf(v.privateKey)), keyVersion: v.keyVersion };
}

export const KEY_FINGERPRINT_HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export interface ListedAccountKey {
	keyVersion: number;
	fingerprintHex: string;
	armored: string;
	released: boolean;
	publicKeyArmored: string;
	transitions: { previousKeyFingerprintHex: string; signature: Uint8Array }[];
}

const HELD_STATES = new Set<string | undefined>([undefined, 'available', 'migration-only']);
const RELEASED_STATES = new Set<string>(['archive-only', 'destroyed-managed', 'unavailable']);

export function validKeyList(args: LoadAccountKeysArgs): ListedAccountKey[] | null {
	const count = args.currentVersion;
	if (!Number.isSafeInteger(count) || count < 1 || !Array.isArray(args.keys) || args.keys.length !== count) {
		return null;
	}
	const listed: (ListedAccountKey | undefined)[] = new Array(count);
	const seen = new Set<string>();
	for (const k of args.keys) {
		if (!k || !Number.isSafeInteger(k.keyVersion) || k.keyVersion < 1 || k.keyVersion > count) return null;
		if (listed[k.keyVersion - 1] || k.isCurrent !== (k.keyVersion === count)) return null;
		const fingerprintHex = typeof k.fingerprintHex === 'string' ? k.fingerprintHex.toLowerCase() : '';
		if (!KEY_FINGERPRINT_HEX.test(fingerprintHex) || seen.has(fingerprintHex)) return null;
		if (typeof k.encryptedPrivateKeyArmored !== 'string') return null;
		const released = typeof k.privateState === 'string' && RELEASED_STATES.has(k.privateState);
		if (!released && !HELD_STATES.has(k.privateState)) return null;
		if (released && (k.encryptedPrivateKeyArmored !== '' || k.isCurrent)) return null;
		if (!Array.isArray(k.transitions) || k.transitions.length > MAX_ENDORSEMENTS) return null;
		const transitions = [];
		for (const t of k.transitions) {
			const previous = typeof t?.previousKeyFingerprintHex === 'string' ? t.previousKeyFingerprintHex.toLowerCase() : '';
			if (!KEY_FINGERPRINT_HEX.test(previous) || previous === fingerprintHex) return null;
			if (!(t.signature instanceof Uint8Array)) return null;
			transitions.push({ previousKeyFingerprintHex: previous, signature: t.signature });
		}
		seen.add(fingerprintHex);
		listed[k.keyVersion - 1] = {
			keyVersion: k.keyVersion,
			fingerprintHex,
			armored: k.encryptedPrivateKeyArmored,
			released,
			publicKeyArmored: typeof k.publicKeyArmored === 'string' ? k.publicKeyArmored : '',
			transitions
		};
	}
	return listed as ListedAccountKey[];
}

export function listAgreesWithVault(
	v: VaultState,
	current: AccountKeyEntry,
	listed: ListedAccountKey[],
	byFingerprint: Map<string, ListedAccountKey>
): boolean {
	for (const entry of v.accountKeys.values()) {
		const same = byFingerprint.get(entry.fingerprintHex);
		if (entry.provisional) {
			if (!same && entry === current) return false;
			continue;
		}
		if (same && same.keyVersion !== entry.keyVersion) return false;
		const slot = listed[entry.keyVersion - 1];
		if (slot && slot.fingerprintHex !== entry.fingerprintHex) return false;
	}
	return true;
}

export interface Endorser {
	fingerprintHex: string;
	publicKeyArmored: string;
}

export function endorserOf(entry: AccountKeyEntry): Endorser {
	return { fingerprintHex: entry.fingerprintHex, publicKeyArmored: entry.privateKey.toPublic().armor() };
}

export async function releasedEndorser(key: ListedAccountKey): Promise<Endorser | null> {
	if (!key.released || !key.publicKeyArmored) return null;
	try {
		const parsed = await openpgp.readKey({ armoredKey: key.publicKeyArmored });
		if (parsed.isPrivate() || fingerprintHexOf(parsed) !== key.fingerprintHex) return null;
		return { fingerprintHex: key.fingerprintHex, publicKeyArmored: key.publicKeyArmored };
	} catch {
		return null;
	}
}

export async function endorsedBy(accountId: string, key: ListedAccountKey, previous: Endorser): Promise<boolean> {
	const transition = key.transitions.find((t) => t.previousKeyFingerprintHex === previous.fingerprintHex);
	if (!transition) return false;
	try {
		await verifyKeyTransition({
			accountId,
			newKeyFingerprint: key.fingerprintHex,
			previousKeyFingerprint: previous.fingerprintHex,
			signature: transition.signature,
			previousPublicKeyArmored: previous.publicKeyArmored
		});
		return true;
	} catch {
		return false;
	}
}

function releasedOf(listed: ListedAccountKey[]): Map<string, number> {
	return new Map(listed.filter((k) => k.released).map((k) => [k.fingerprintHex, k.keyVersion]));
}

function versionsOf(released: Map<string, number>): number[] {
	return [...released.values()].sort((a, b) => a - b);
}

function checkProductKeyList(v: VaultState, args: LoadAccountKeysArgs): LoadAccountKeysResponse {
	const listed = validKeyList(args);
	if (!listed) return { ok: false, code: 'key_list_invalid' };
	const currentFingerprintHex = fingerprintHexOf(v.privateKey);
	const loaded: string[] = [];
	const failed: number[] = [];
	for (const k of listed) {
		const held = v.accountKeys.get(k.fingerprintHex);
		if (held && held.keyVersion !== k.keyVersion) return { ok: false, code: 'key_list_invalid' };
		if (held) loaded.push(k.fingerprintHex);
		else if (!k.released) failed.push(k.keyVersion);
	}
	const released = releasedOf(listed);
	v.releasedKeys = released;
	announceAccountKeys(v, false);
	return {
		ok: true,
		loaded,
		failed,
		unverified: [],
		released: versionsOf(released),
		currentFingerprintHex,
		keyVersion: v.keyVersion,
		currentChanged: false
	};
}

export async function handleLoadAccountKeys(args: LoadAccountKeysArgs): Promise<LoadAccountKeysResponse> {
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (v.product === 'app') return checkProductKeyList(v, args);
	if (v.authScheme !== 'opaque_v1' || !v.keyPassword) return { ok: false, code: 'not_opaque' };
	const start = v.accountKeys.get(fingerprintHexOf(v.privateKey));
	if (!start) return { ok: false, code: 'not_opaque' };
	const listed = validKeyList(args);
	if (!listed) return { ok: false, code: 'key_list_invalid' };
	const byFingerprint = new Map(listed.map((k) => [k.fingerprintHex, k]));
	if (!listAgreesWithVault(v, start, listed, byFingerprint)) return { ok: false, code: 'key_list_invalid' };

	const startVersion = byFingerprint.get(start.fingerprintHex)?.keyVersion ?? start.keyVersion;
	const held = new Set<string>();
	for (const entry of v.accountKeys.values()) {
		const same = byFingerprint.get(entry.fingerprintHex);
		if (!entry.provisional || !same) continue;
		if (entry === start || same.keyVersion < startVersion) {
			entry.keyVersion = same.keyVersion;
			delete entry.provisional;
		} else {
			held.add(entry.fingerprintHex);
		}
	}

	const loaded: string[] = [];
	const failed: number[] = [];
	const unverified: number[] = [];
	const candidates = new Map<number, AccountKeyEntry>();
	for (const k of listed) {
		const mine = v.accountKeys.get(k.fingerprintHex);
		if (mine && held.has(k.fingerprintHex)) {
			candidates.set(k.keyVersion, {
				keyVersion: k.keyVersion,
				fingerprintHex: k.fingerprintHex,
				privateKey: mine.privateKey,
				armoredEncrypted: mine.armoredEncrypted
			});
			continue;
		}
		if (mine) {
			loaded.push(k.fingerprintHex);
			continue;
		}
		if (k.released) continue;
		const unlocked = await unlockAccountKey(k.armored, v.keyPassword);
		if (!unlocked || unlocked.fingerprintHex !== k.fingerprintHex) {
			failed.push(k.keyVersion);
			continue;
		}
		candidates.set(k.keyVersion, {
			keyVersion: k.keyVersion,
			fingerprintHex: k.fingerprintHex,
			privateKey: unlocked.privateKey,
			armoredEncrypted: k.armored
		});
	}

	let trusted = start;
	let head = endorserOf(start);
	for (let version = start.keyVersion + 1; version <= listed.length; version++) {
		const key = listed[version - 1];
		const next = candidates.get(version);
		if (next) {
			if (!(await endorsedBy(v.accountId, key, head))) break;
			candidates.delete(version);
			v.accountKeys.set(next.fingerprintHex, next);
			loaded.push(next.fingerprintHex);
			trusted = next;
			head = endorserOf(next);
			continue;
		}
		const passed = await releasedEndorser(key);
		if (!passed || !(await endorsedBy(v.accountId, key, head))) break;
		head = passed;
	}
	for (const [version, entry] of candidates) {
		if (version < trusted.keyVersion) {
			v.accountKeys.set(entry.fingerprintHex, entry);
			loaded.push(entry.fingerprintHex);
		} else {
			unverified.push(version);
		}
	}

	const currentChanged = trusted.fingerprintHex !== start.fingerprintHex;
	const released = releasedOf(listed);
	v.releasedKeys = released;
	makeCurrent(v, trusted);
	await persistAccountKeys(v);
	announceAccountKeys(v, currentChanged);
	return {
		ok: true,
		loaded,
		failed,
		unverified: unverified.sort((a, b) => a - b),
		released: versionsOf(released),
		currentFingerprintHex: trusted.fingerprintHex,
		keyVersion: v.keyVersion,
		currentChanged
	};
}

export function handleListAccountKeys(args: ListAccountKeysArgs): ListAccountKeysResponse {
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	const currentFp = fingerprintHexOf(v.privateKey);
	return {
		ok: true,
		keyVersion: v.keyVersion,
		keys: [...v.accountKeys.values()]
			.sort((a, b) => b.keyVersion - a.keyVersion)
			.map((e) => ({
				fingerprintHex: e.fingerprintHex,
				keyVersion: e.keyVersion,
				isCurrent: e.fingerprintHex === currentFp
			}))
	};
}

export async function endorse(
	key: openpgp.PrivateKey,
	payload: Uint8Array,
	date: Date
): Promise<Uint8Array> {
	const signature = await openpgp.sign({
		message: await openpgp.createMessage({ binary: payload }),
		signingKeys: key,
		signingKeyIDs: key.getKeyID(),
		detached: true,
		format: 'binary',
		date
	});
	return signature as Uint8Array;
}

export async function handlePrepareKeyRotation(
	args: PrepareKeyRotationArgs
): Promise<PrepareKeyRotationResponse> {
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (v.authScheme !== 'opaque_v1' || !v.keyPassword) return { ok: false, code: 'not_opaque' };
	if (
		args.expectedKeyVersion !== v.keyVersion ||
		v.accountKeys.get(fingerprintHexOf(v.privateKey))?.provisional === true
	) {
		return { ok: false, code: 'stale_key_version' };
	}
	const { emails } = planUids(args.emails, []);
	if (emails.length === 0) return { ok: false, code: 'no_emails' };
	const released = v.releasedKeys ?? new Map<string, number>();
	const floor = Math.max(0, v.keyVersion - MAX_ENDORSEMENTS);
	const required = [...v.accountKeys.values()]
		.filter((e) => e.keyVersion > floor && !released.has(e.fingerprintHex))
		.sort((a, b) => b.keyVersion - a.keyVersion);
	const versions = new Set([...required.map((e) => e.keyVersion), ...released.values()]);
	for (let version = v.keyVersion; version > floor; version--) {
		if (!versions.has(version)) return { ok: false, code: 'key_history_incomplete' };
	}
	try {
		const now = Date.now() + (args.serverClockOffsetMs ?? 0);
		const generated = await generateMailKey(args.profile ?? currentMailProfile(v.privateKey), {
			userIDs: emails.map((email) => ({ email })),
			date: keyCreationDate(now)
		});
		const fingerprintHex = fingerprintHexOf(generated.privateKey);
		if (v.accountKeys.has(fingerprintHex)) return { ok: false, code: 'unknown' };
		const locked = await lockKey(generated.privateKey, v.keyPassword);
		const armoredEncrypted = locked.armor();
		const publicKeyArmored = generated.publicKey.armor();
		const transitions = [];
		for (const entry of required) {
			const signature = await endorse(
				entry.privateKey,
				keyTransitionPayload(args.accountId, fingerprintHex, entry.fingerprintHex),
				new Date(now)
			);
			await verifyKeyTransition({
				accountId: args.accountId,
				newKeyFingerprint: fingerprintHex,
				previousKeyFingerprint: entry.fingerprintHex,
				signature,
				previousPublicKeyArmored: entry.privateKey.toPublic().armor()
			});
			transitions.push({ previousKeyFingerprintHex: entry.fingerprintHex, signature });
		}
		pendingRotations.set(args.accountId, {
			fingerprintHex,
			keyVersion: v.keyVersion + 1,
			privateKey: generated.privateKey,
			armoredEncrypted,
			expiresAt: Date.now() + PENDING_LOGIN_TTL_MS
		});
		return {
			ok: true,
			publicKeyArmored,
			encryptedPrivateKey: armoredEncrypted,
			fingerprintHex,
			keyVersion: v.keyVersion + 1,
			transitions
		};
	} catch (err) {
		console.warn('keystore: prepareKeyRotation failed', err);
		return { ok: false, code: 'unknown' };
	}
}

export async function handleCommitKeyRotation(
	args: CommitKeyRotationArgs
): Promise<CommitKeyRotationResponse> {
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	const pending = pendingRotations.get(args.accountId);
	if (
		!pending ||
		pending.expiresAt < Date.now() ||
		pending.fingerprintHex !== args.fingerprintHex.toLowerCase()
	) {
		return { ok: false, code: 'no_pending_rotation' };
	}
	pendingRotations.delete(args.accountId);
	const entry: AccountKeyEntry = {
		keyVersion: v.accountKeys.get(pending.fingerprintHex)?.keyVersion ?? pending.keyVersion,
		fingerprintHex: pending.fingerprintHex,
		privateKey: pending.privateKey,
		armoredEncrypted: pending.armoredEncrypted
	};
	v.accountKeys.set(entry.fingerprintHex, entry);
	makeCurrent(v, entry);
	await persistAccountKeys(v);
	announceAccountKeys(v, true);
	broadcast({ type: 'vaultChanged', accountId: v.accountId, email: v.email });
	return { ok: true, keyVersion: v.keyVersion };
}

export function handleAbandonKeyRotation(args: AbandonKeyRotationArgs): void {
	pendingRotations.delete(args.accountId);
}

function currentMailProfile(key: openpgp.Key): MailProfileId {
	return key.keyPacket.version === 6 && key.keyPacket.algorithm === ALGO_MLDSA65_ED25519 ? 'mail-pq-v1' : 'mail-classic-v1';
}
