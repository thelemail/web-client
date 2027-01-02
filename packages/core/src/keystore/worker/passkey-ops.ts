/// <reference lib="webworker" />

import type { PasskeyDescriptor } from '../credential/passkey';
import { openPasskeySlot, parsePasskeyDescriptor, passkeyHash, passkeyStagedDigest, samePasskey, sealPasskeySlot } from '../credential/passkey';
import type { HeadMigration } from '../credential/statement';
import { effectsOf, encodeProof, signProof } from '../credential/statement';
import { deriveMasterKeyId, derivePgpPassphrase } from '../opaque-params';
import { b64decode, b64encode, bytesEqual, sha256 } from '../productkeys/encoding';
import { fail } from '../productkeys/errors';
import { headHash } from '../productkeys/head';
import type {
	CredentialTargetVerifyResponse,
	PasskeyMigration,
	PasskeyRemoveArgs,
	PasskeyStageArgs,
	PasskeyStageResponse,
	PasskeyUnlockArgs,
	PasskeyUnlockResponse,
	PasskeyVerifyArgs,
	StagedPasskey,
	SuccessorState
} from '../protocol';
import type { CredentialHeads } from './credential-ops';
import { drop, openCurrentKeys, pending, refused, roundTrip } from './credential-ops';
import { openVault } from './open-vault';
import type { VaultState } from './state';
import { vaults } from './state';

async function signedHead(heads: CredentialHeads, v: VaultState, state: SuccessorState, migration: HeadMigration) {
	const next = await heads.build(v, state, migration);
	return { head: b64encode(next.head), headMac: b64encode(next.mac), authoritySignature: b64encode(next.authoritySignature) };
}

const noSource = { sourceCredential: null, sourceSlot: null } as const;

async function digestOf(accountId: string, migration: PasskeyMigration, credentialHash: Uint8Array, staged: StagedPasskey): Promise<Uint8Array> {
	if (!staged.wrapper) fail('malformed', 'the passkey has no wrapper');
	return passkeyStagedDigest(accountId, migration, {
		credentialHash,
		wrapperHash: await sha256(b64decode(staged.wrapper)),
		masterKeyId: b64decode(staged.masterKeyId),
		headHash: await headHash(b64decode(staged.head))
	});
}

async function openMasterKey(prfOutput: Uint8Array, descriptor: PasskeyDescriptor, wrapper: string, masterKeyId: string): Promise<Uint8Array> {
	const amk = await openPasskeySlot(prfOutput, descriptor, b64decode(wrapper));
	if (!bytesEqual(await deriveMasterKeyId(amk), b64decode(masterKeyId))) {
		amk.fill(0);
		fail('context', 'the passkey opens a master key with another id');
	}
	return amk;
}

export async function handlePasskeyStage(args: PasskeyStageArgs, heads: CredentialHeads): Promise<PasskeyStageResponse> {
	const { accountId, migration, passkey, prfOutput, successor } = args;
	try {
		const v = vaults.get(accountId);
		if (!v) return { ok: false, code: 'locked' };
		if (!v.masterKey || migration.kind !== 'passkey_enroll') return { ok: false, code: 'unsupported' };
		const descriptor: PasskeyDescriptor = {
			accountId,
			credentialId: migration.migrationId,
			slotId: migration.slotId,
			rpId: migration.rpId,
			webauthnCredentialId: b64decode(passkey.webauthnCredentialId),
			publicKeyHash: b64decode(passkey.publicKeyHash),
			prfInput: b64decode(passkey.prfInput)
		};
		const wrapper = await sealPasskeySlot(
			prfOutput,
			descriptor,
			{ amkEpoch: successor.scope.amkEpoch, credentialGeneration: migration.sourceCredentialGeneration, createdAuthEpoch: migration.sourceAuthEpoch },
			v.masterKey
		);
		const credential = await passkeyHash(descriptor);
		const staged: StagedPasskey = {
			wrapper: b64encode(wrapper),
			masterKeyId: b64encode(await deriveMasterKeyId(v.masterKey)),
			...(await signedHead(heads, v, successor, {
				id: migration.migrationId,
				...noSource,
				targetCredential: credential,
				targetSlot: await sha256(wrapper),
				effects: effectsOf(migration.kind)
			}))
		};
		const digest = await digestOf(accountId, migration, credential, staged);
		drop(accountId);
		pending.set(accountId, { migrationId: migration.migrationId, kind: migration.kind, digest, proved: null });
		return { ok: true, staged };
	} catch (err) {
		return refused(err);
	} finally {
		prfOutput.fill(0);
	}
}

export async function handlePasskeyVerify(args: PasskeyVerifyArgs, heads: CredentialHeads): Promise<CredentialTargetVerifyResponse> {
	const { accountId, migration, staged, prfOutput } = args;
	let amk: Uint8Array | undefined;
	try {
		const v = vaults.get(accountId);
		if (!v) return { ok: false, code: 'locked' };
		if (!v.masterKey) return { ok: false, code: 'unsupported' };
		const target = pending.get(accountId);
		if (target?.kind !== 'passkey_enroll' || target.migrationId !== migration.migrationId) return { ok: false, code: 'no_pending_operation' };
		const descriptor = parsePasskeyDescriptor(b64decode(args.descriptor));
		const digest = await digestOf(accountId, migration, await passkeyHash(descriptor), staged);
		if (!bytesEqual(digest, target.digest)) fail('context', 'the server returned another staged passkey');
		amk = await openMasterKey(prfOutput, descriptor, staged.wrapper!, staged.masterKeyId);
		if (!bytesEqual(v.masterKey, amk)) fail('context', 'the staged passkey opens another master key');
		const keys = await openCurrentKeys(v, {}, await derivePgpPassphrase(amk));
		await heads.verify(amk, accountId, b64decode(staged.head), b64decode(staged.headMac), args.secretBundles);
		for (const key of keys) await roundTrip(key);
		const proof = encodeProof(accountId, migration, digest, b64decode(args.challenge));
		return { ok: true, proof: b64encode(proof), signature: b64encode(await signProof(proof, keys[0])) };
	} catch (err) {
		return refused(err);
	} finally {
		prfOutput.fill(0);
		amk?.fill(0);
	}
}

export async function handlePasskeyRemove(args: PasskeyRemoveArgs, heads: CredentialHeads): Promise<PasskeyStageResponse> {
	const { accountId, migration, removed, successor } = args;
	const v = vaults.get(accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (!v.masterKey || migration.kind !== 'passkey_remove') return { ok: false, code: 'unsupported' };
	try {
		const head = await signedHead(heads, v, successor, {
			id: migration.migrationId,
			...noSource,
			targetCredential: null,
			targetSlot: null,
			removedPasskeys: [{ credential: b64decode(removed.credentialHash), slot: b64decode(removed.wrapperHash) }],
			effects: effectsOf(migration.kind)
		});
		return { ok: true, staged: { masterKeyId: b64encode(await deriveMasterKeyId(v.masterKey)), ...head } };
	} catch (err) {
		return refused(err);
	}
}

export async function handlePasskeyUnlock(args: PasskeyUnlockArgs): Promise<PasskeyUnlockResponse> {
	const { accountId, prfOutput } = args;
	let amk: Uint8Array | undefined;
	let opened = false;
	try {
		const descriptor = parsePasskeyDescriptor(b64decode(args.descriptor));
		const used = { webauthnCredentialId: b64decode(args.webauthnCredentialId), prfInput: b64decode(args.prfInput) };
		if (descriptor.accountId !== accountId || descriptor.rpId !== args.rpId || !samePasskey(descriptor, used)) {
			fail('context', 'the server describes another passkey');
		}
		amk = await openMasterKey(prfOutput, descriptor, args.wrapper, args.masterKeyId);
		await openVault({
			accountId,
			email: args.email,
			masterKey: amk,
			encryptedPrivateKey: args.encryptedPrivateKey,
			credential: { authScheme: 'opaque_v1', masterKeyId: args.masterKeyId }
		});
		opened = true;
		return { ok: true };
	} catch (err) {
		console.warn('keystore: the passkey did not open the vault', err);
		return { ok: false, code: 'unwrap_failed' };
	} finally {
		prfOutput.fill(0);
		if (!opened) amk?.fill(0);
	}
}
