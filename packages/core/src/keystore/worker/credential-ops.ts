/// <reference lib="webworker" />

import type * as openpgp from 'openpgp';
import { client as opaqueClient, ready as opaqueReady } from '@serenity-kit/opaque';
import { lockKey } from '$core/keys/pgpKeys';
import type { HeadMigration, MigrationContext, StagedHashes } from '../credential/statement';
import { encodeProof, recordHash, revokesSessions, signProof, stagedDigest, TARGET_CONFIG_DIGEST, TARGET_PROFILE } from '../credential/statement';
import type { VaultRecord } from '../idb';
import { deleteVault, putVault } from '../idb';
import { wipeOpaqueOperation } from '../opaque-ops';
import {
	KEY_STRETCHING,
	OPAQUE_PARAMS_VERSION,
	SERVER_IDENTITY,
	base64UrlToBytes,
	clientIdentity,
	deriveMasterKeyId,
	derivePgpPassphrase,
	generateAMK,
	unwrapMasterKey,
	wrapMasterKey
} from '../opaque-params';
import { open, seal } from '../pgp/profileAdapter';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode, bytesEqual, sha256 } from '../productkeys/encoding';
import { fail, ProductKeysError } from '../productkeys/errors';
import { headHash } from '../productkeys/head';
import type { StoredBundle } from '../productkeys/read';
import type {
	CredentialTargetAbandonArgs,
	CredentialTargetCommitArgs,
	CredentialTargetCommitResponse,
	CredentialTargetStageArgs,
	CredentialTargetStageResponse,
	CredentialTargetStartArgs,
	CredentialTargetStartResponse,
	CredentialTargetVerifyArgs,
	CredentialTargetVerifyResponse,
	SourceCredential,
	StagedCredential,
	SuccessorState
} from '../protocol';
import { fromOpaqueWire, newOpaqueOperationId, reapOpaqueOps, toOpaqueWire } from './opaque-account';
import type { AccountKeyEntry, VaultState } from './state';
import { broadcast, cachedRecords, fingerprintHexOf, onVaultGone, opaqueOps, seedAccountKeys, storedAccountKeys, unlockAccountKey, vaults } from './state';

const CANARY_LEN = 32;

export interface CredentialHeads {
	build(v: VaultState, state: SuccessorState, migration: HeadMigration): Promise<{ head: Uint8Array; mac: Uint8Array; authoritySignature: Uint8Array }>;
	verify(amk: Uint8Array, accountId: string, head: Uint8Array, mac: Uint8Array, bundles: StoredBundle[]): Promise<void>;
}

interface ProvedTarget {
	masterKey: Uint8Array;
	staged: StagedCredential;
}

interface PendingTarget {
	migrationId: string;
	digest: Uint8Array;
	proved: ProvedTarget | null;
}

const pending = new Map<string, PendingTarget>();

function drop(accountId: string): void {
	pending.get(accountId)?.proved?.masterKey.fill(0);
	pending.delete(accountId);
}

onVaultGone((accountId) => {
	if (accountId) drop(accountId);
	else for (const id of [...pending.keys()]) drop(id);
});

function hex(b: Uint8Array): string {
	return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function contextOf(source: SourceCredential): MigrationContext {
	const { migration } = source;
	const targetConfigDigest = b64decode(migration.targetConfigDigest);
	if (migration.targetProfileId !== TARGET_PROFILE || hex(targetConfigDigest) !== TARGET_CONFIG_DIGEST) {
		fail('profile', 'the server asks for a credential profile this client does not pin');
	}
	return { ...migration, targetConfigDigest };
}

async function hashesOf(staged: StagedCredential): Promise<StagedHashes> {
	return {
		recordHash: await recordHash(b64decode(staged.opaqueRecord)),
		wrapperHash: await sha256(b64decode(staged.wrappedMasterKey)),
		masterKeyId: b64decode(staged.masterKeyId),
		protectedKeyHash: staged.encryptedPrivateKey ? await sha256(utf8(staged.encryptedPrivateKey)) : null,
		headHash: staged.head ? await headHash(b64decode(staged.head)) : null
	};
}

function refused(err: unknown): { ok: false; code: 'rejected'; message: string } {
	if (err instanceof ProductKeysError) return { ok: false, code: 'rejected', message: err.message };
	throw err;
}

export async function handleCredentialTargetStart(args: CredentialTargetStartArgs): Promise<CredentialTargetStartResponse> {
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	await opaqueReady;
	reapOpaqueOps();
	const { clientRegistrationState, registrationRequest } = opaqueClient.startRegistration({ password: args.password });
	const operationId = newOpaqueOperationId();
	opaqueOps.set(operationId, {
		kind: 'credentialTarget',
		at: Date.now(),
		clientState: clientRegistrationState,
		password: args.password,
		accountId: args.accountId
	});
	return { ok: true, operationId, registrationRequest: fromOpaqueWire(registrationRequest) };
}

export async function handleCredentialUpgradeStart(args: CredentialTargetStartArgs): Promise<CredentialTargetStartResponse> {
	if (vaults.get(args.accountId)?.masterKey) return { ok: false, code: 'unsupported' };
	return handleCredentialTargetStart(args);
}

export async function handleCredentialTargetStage(args: CredentialTargetStageArgs, heads?: CredentialHeads): Promise<CredentialTargetStageResponse> {
	const op = opaqueOps.take(args.operationId);
	const v = vaults.get(args.accountId);
	if (!v) {
		if (op) wipeOpaqueOperation(op);
		return { ok: false, code: 'locked' };
	}
	if (!op || op.kind !== 'credentialTarget' || op.accountId !== args.accountId || !op.clientState || !op.password) {
		if (op) wipeOpaqueOperation(op);
		return { ok: false, code: 'no_pending_operation' };
	}
	let exportKey: Uint8Array | undefined;
	let minted: Uint8Array | undefined;
	try {
		const context = contextOf(args.source);
		const upgrade = context.kind === 'srp_to_opaque';
		if (upgrade === !!v.masterKey || (args.successor && !heads)) return { ok: false, code: 'unsupported' };
		await opaqueReady;
		const finished = opaqueClient.finishRegistration({
			password: op.password,
			registrationResponse: toOpaqueWire(args.registrationResponse),
			clientRegistrationState: op.clientState,
			identifiers: { client: clientIdentity(args.accountId, false), server: SERVER_IDENTITY },
			keyStretching: KEY_STRETCHING
		});
		exportKey = base64UrlToBytes(finished.exportKey);
		if (upgrade) minted = generateAMK();
		const amk = minted ?? v.masterKey!;
		const staged: StagedCredential = {
			opaqueRecord: fromOpaqueWire(finished.registrationRecord),
			opaqueParamsVersion: OPAQUE_PARAMS_VERSION,
			wrappedMasterKey: b64encode(await wrapMasterKey(exportKey, amk, false)),
			masterKeyId: b64encode(await deriveMasterKeyId(amk))
		};
		if (minted) staged.encryptedPrivateKey = (await lockKey(v.privateKey, await derivePgpPassphrase(minted))).armor();
		if (args.successor && heads) {
			const target = await hashesOf(staged);
			if (!args.source.sourceWrapperHash) fail('context', 'the source credential has no wrapper');
			const next = await heads.build(v, args.successor, {
				id: context.migrationId,
				sourceCredential: b64decode(args.source.sourceRecordHash),
				targetCredential: target.recordHash,
				sourceSlot: b64decode(args.source.sourceWrapperHash),
				targetSlot: target.wrapperHash,
				revokesSessions: revokesSessions(context.kind)
			});
			staged.head = b64encode(next.head);
			staged.headMac = b64encode(next.mac);
			staged.authoritySignature = b64encode(next.authoritySignature);
		}
		const digest = await stagedDigest(args.accountId, context, await hashesOf(staged));
		drop(args.accountId);
		pending.set(args.accountId, { migrationId: context.migrationId, digest, proved: null });
		return { ok: true, staged };
	} catch (err) {
		return refused(err);
	} finally {
		exportKey?.fill(0);
		minted?.fill(0);
		wipeOpaqueOperation(op);
	}
}

async function openTarget(exportKey: Uint8Array, staged: StagedCredential): Promise<Uint8Array> {
	let amk: Uint8Array;
	try {
		amk = await unwrapMasterKey(exportKey, b64decode(staged.wrappedMasterKey), false);
	} catch {
		fail('decrypt', 'the staged master key does not open');
	}
	if (!bytesEqual(await deriveMasterKeyId(amk), b64decode(staged.masterKeyId))) {
		amk.fill(0);
		fail('context', 'the staged master key has another id');
	}
	return amk;
}

async function reopen(entry: Pick<AccountKeyEntry, 'fingerprintHex'>, armored: string, passphrase: string): Promise<openpgp.PrivateKey> {
	const opened = await unlockAccountKey(armored, passphrase);
	if (!opened || opened.fingerprintHex !== entry.fingerprintHex) fail('decrypt', 'the staged credential does not open the current keys');
	return opened.privateKey;
}

async function roundTrip(key: openpgp.PrivateKey): Promise<void> {
	const canary = crypto.getRandomValues(new Uint8Array(CANARY_LEN));
	const message = await seal({ scope: 'storage', plaintext: canary, recipients: [key.toPublic()] });
	const { data } = await open({ scope: 'storage', message, decryptionKeys: key, format: 'binary' });
	if (!(data instanceof Uint8Array) || !bytesEqual(data, canary)) fail('decrypt', 'the staged keys do not round-trip');
}

async function openCurrentKeys(v: VaultState, staged: StagedCredential, passphrase: string): Promise<openpgp.PrivateKey[]> {
	const signer = fingerprintHexOf(v.privateKey);
	if (staged.encryptedPrivateKey) return [await reopen({ fingerprintHex: signer }, staged.encryptedPrivateKey, passphrase)];
	const current = [await reopen({ fingerprintHex: signer }, v.armoredEncryptedPrivateKey, passphrase)];
	for (const entry of v.accountKeys.values()) {
		if (entry.fingerprintHex !== signer) await reopen(entry, entry.armoredEncrypted, passphrase);
	}
	for (const entry of v.pq?.keys.values() ?? []) {
		const opened = await reopen(entry, entry.armoredEncrypted, passphrase);
		if (entry.fingerprintHex === v.pq!.current.fingerprintHex) current.push(opened);
	}
	return current;
}

export async function handleCredentialTargetVerify(args: CredentialTargetVerifyArgs, heads?: CredentialHeads): Promise<CredentialTargetVerifyResponse> {
	const op = opaqueOps.take(args.operationId);
	const v = vaults.get(args.accountId);
	const target = pending.get(args.accountId);
	let amk: Uint8Array | undefined;
	let kept = false;
	try {
		if (!v) return { ok: false, code: 'locked' };
		if (!op?.exportKey || op.accountId !== args.accountId || !target || target.migrationId !== args.source.migration.migrationId) {
			return { ok: false, code: 'no_pending_operation' };
		}
		const context = contextOf(args.source);
		const digest = await stagedDigest(args.accountId, context, await hashesOf(args.staged));
		if (!bytesEqual(digest, target.digest)) fail('context', 'the server returned another staged credential');
		amk = await openTarget(op.exportKey, args.staged);
		if (v.masterKey && !bytesEqual(v.masterKey, amk)) fail('context', 'the staged credential opens another master key');
		const keys = await openCurrentKeys(v, args.staged, await derivePgpPassphrase(amk));
		if (args.staged.head) {
			if (!heads || !args.staged.headMac) return { ok: false, code: 'unsupported' };
			await heads.verify(amk, args.accountId, b64decode(args.staged.head), b64decode(args.staged.headMac), args.secretBundles);
		}
		for (const key of keys) await roundTrip(key);
		const proof = encodeProof(args.accountId, context, digest, b64decode(args.challenge));
		const signature = await signProof(proof, keys[0]);
		target.proved?.masterKey.fill(0);
		target.proved = { masterKey: amk, staged: args.staged };
		kept = true;
		return { ok: true, proof: b64encode(proof), signature: b64encode(signature) };
	} catch (err) {
		return refused(err);
	} finally {
		if (!kept) amk?.fill(0);
		if (op) wipeOpaqueOperation(op);
	}
}

async function persist(v: VaultState, record: VaultRecord): Promise<boolean> {
	try {
		await putVault(record);
		cachedRecords.set(v.accountId, record);
		return true;
	} catch (err) {
		console.warn('keystore: the new credential was not stored', err);
		cachedRecords.delete(v.accountId);
		await deleteVault(v.accountId).catch((e) => console.warn('keystore: stale vault was not removed', e));
		return false;
	}
}

export async function handleCredentialTargetCommit(args: CredentialTargetCommitArgs): Promise<CredentialTargetCommitResponse> {
	const target = pending.get(args.accountId);
	const v = vaults.get(args.accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (!target?.proved || target.migrationId !== args.migrationId) return { ok: false, code: 'no_pending_operation' };
	const { masterKey, staged } = target.proved;
	pending.delete(args.accountId);

	const credential = {
		authScheme: 'opaque_v1' as const,
		wrappedMasterKey: staged.wrappedMasterKey,
		masterKeyId: staged.masterKeyId,
		opaqueParamsVersion: staged.opaqueParamsVersion
	};
	let record: VaultRecord | undefined;
	if (v.masterKey) {
		masterKey.fill(0);
		Object.assign(v, credential);
		const previous = cachedRecords.get(args.accountId);
		if (previous) record = { ...previous, ...credential, updatedAt: Date.now() };
	} else {
		Object.assign(v, credential, {
			masterKey,
			keyPassword: await derivePgpPassphrase(masterKey),
			armoredEncryptedPrivateKey: staged.encryptedPrivateKey!,
			srpSalt: undefined,
			keySalt: undefined,
			wrapKey: undefined
		});
		await seedAccountKeys(v);
		record = {
			accountId: v.accountId,
			email: v.email,
			...credential,
			armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey,
			...storedAccountKeys(v),
			updatedAt: Date.now()
		};
	}
	const persisted = record ? await persist(v, record) : true;
	broadcast({ type: 'vaultChanged', accountId: v.accountId, email: v.email });
	return { ok: true, persisted };
}

export function handleCredentialTargetAbandon(args: CredentialTargetAbandonArgs): void {
	drop(args.accountId);
}
