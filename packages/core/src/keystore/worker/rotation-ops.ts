/// <reference lib="webworker" />

import * as openpgp from 'openpgp';
import { lockKey } from '$core/keys/pgpKeys';
import type { RotationContext, RotationHashes } from '../credential/rotation';
import { rotatedRecoveryHash, rotationStagedDigest } from '../credential/rotation';
import { encodeProof, recordHash, signProof } from '../credential/statement';
import { wipeOpaqueOperation, type OpaqueOperation } from '../opaque-ops';
import { deriveMasterKeyId, derivePgpPassphrase, generateAMK, OPAQUE_PARAMS_VERSION, wrapMasterKey } from '../opaque-params';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode, bytesEqual, sha256 } from '../productkeys/encoding';
import { fail } from '../productkeys/errors';
import { headHash } from '../productkeys/head';
import type {
	CredentialTargetCommitArgs,
	CredentialTargetCommitResponse,
	CredentialTargetVerifyResponse,
	LockedAccountKey,
	RotatedCredential,
	RotationRegistration,
	RotationStageArgs,
	RotationStageResponse,
	RotationVerifyArgs,
	SourceCredential,
	StagedRotation
} from '../protocol';
import { RecoveryKitError } from '../recoverykit/errors';
import { newWrapper } from '../recoverykit/kit';
import type { CredentialHeads } from './credential-ops';
import { drop, finishTarget, hashOrNull, openTarget, pending, persist, pinnedConfigDigest, refused, roundTrip } from './credential-ops';
import type { AccountKeyEntry, VaultState } from './state';
import { broadcast, cachedRecords, fingerprintHexOf, opaqueOps, pendingRotations, storedAccountKeys, vaults } from './state';

function contextOf({ migration }: SourceCredential): RotationContext {
	const { sourceRecoveryEpoch, sourceAmkEpoch } = migration;
	if (sourceRecoveryEpoch === undefined || sourceAmkEpoch === undefined) fail('malformed', 'rotation epochs');
	return { ...migration, sourceRecoveryEpoch, sourceAmkEpoch, targetConfigDigest: pinnedConfigDigest(migration) };
}

const credentialHashes = async (c: RotatedCredential) => ({ record: await recordHash(b64decode(c.opaqueRecord)), wrapper: await sha256(b64decode(c.wrappedMasterKey)) });

async function hashesOf(staged: Omit<StagedRotation, 'head' | 'headMac' | 'authoritySignature' | 'secretBundles'>): Promise<Omit<RotationHashes, 'headHash'>> {
	const [password, recovery] = [await credentialHashes(staged.password), await credentialHashes(staged.recovery)];
	return {
		passwordRecordHash: password.record,
		passwordWrapperHash: password.wrapper,
		recoveryRecordHash: recovery.record,
		recoveryWrapperHash: recovery.wrapper,
		kitId: staged.kitId,
		kitWrapperHash: await sha256(b64decode(staged.kitWrapper)),
		masterKeyId: b64decode(staged.masterKeyId),
		keys: await Promise.all(staged.keys.map(async ({ scope, keyVersion, encryptedPrivateKey }) => ({ scope, keyVersion, privateKeyHash: await sha256(utf8(encryptedPrivateKey)) })))
	};
}

async function openKey(armored: string, passphrase: string): Promise<openpgp.PrivateKey> {
	try {
		return await openpgp.decryptKey({ privateKey: await openpgp.readPrivateKey({ armoredKey: armored }), passphrase });
	} catch {
		fail('decrypt', 'an account key does not open');
	}
}

function heldKeys(v: VaultState): { scope: LockedAccountKey['scope']; keyVersion: number; fingerprintHex: string }[] {
	const external = [...v.accountKeys.values()].filter((k) => !v.releasedKeys?.has(k.fingerprintHex));
	return [
		...external.map(({ keyVersion, fingerprintHex }) => ({ scope: 'external' as const, keyVersion, fingerprintHex })),
		...[...(v.pq?.keys.values() ?? [])].map(({ keyVersion, fingerprintHex }) => ({ scope: 'internal-pq' as const, keyVersion, fingerprintHex }))
	];
}

function adoptLocked(entries: Map<string, AccountKeyEntry>, scope: LockedAccountKey['scope'], locked: LockedAccountKey[]): void {
	for (const [fingerprintHex, entry] of entries) {
		const next = locked.find((k) => k.scope === scope && k.keyVersion === entry.keyVersion);
		if (next) entry.armoredEncrypted = next.encryptedPrivateKey;
		else entries.delete(fingerprintHex);
	}
}

async function openKeys(v: VaultState, keys: LockedAccountKey[], passphrase: string): Promise<Map<string, openpgp.PrivateKey>> {
	const opened = new Map<string, openpgp.PrivateKey>();
	for (const k of keys) {
		const key = await openKey(k.encryptedPrivateKey, passphrase);
		const fingerprintHex = fingerprintHexOf(key);
		const held = heldKeys(v).some((h) => h.scope === k.scope && h.keyVersion === k.keyVersion && h.fingerprintHex === fingerprintHex);
		if (!held || opened.has(fingerprintHex)) fail('context', 'the account keys are not the keys this device holds');
		opened.set(fingerprintHex, key);
	}
	if (opened.size !== heldKeys(v).length) fail('context', 'an account key is missing');
	return opened;
}

async function relock(key: openpgp.PrivateKey, passphrase: string): Promise<string> {
	const armored = (await lockKey(key, passphrase)).armor();
	const locked = await openpgp.readPrivateKey({ armoredKey: armored });
	if (!bytesEqual(locked.toPublic().write(), key.toPublic().write())) fail('context', 're-locking changed a public key');
	return armored;
}

function takeTarget(accountId: string, operationId: string, recovery: boolean): OpaqueOperation | null {
	const op = opaqueOps.take(operationId);
	if (!op) return null;
	if (op.accountId === accountId && !!op.recovery === recovery) return op;
	wipeOpaqueOperation(op);
	return null;
}

async function register(accountId: string, op: OpaqueOperation, { registrationResponse }: RotationRegistration, amk: Uint8Array): Promise<RotatedCredential> {
	const { opaqueRecord, exportKey } = await finishTarget(accountId, op, registrationResponse);
	try {
		return { opaqueRecord, wrappedMasterKey: b64encode(await wrapMasterKey(exportKey, amk, !!op.recovery)) };
	} finally {
		exportKey.fill(0);
	}
}

export async function handleRotationStage(args: RotationStageArgs, heads: CredentialHeads): Promise<RotationStageResponse> {
	const { accountId, source, successor } = args;
	const v = vaults.get(accountId);
	const password = takeTarget(accountId, args.password.operationId, false);
	const recovery = takeTarget(accountId, args.recovery.operationId, true);
	let amk: Uint8Array | undefined;
	try {
		if (!v) return { ok: false, code: 'locked' };
		if (!v.masterKey || source.migration.kind !== 'amk_rotation') return { ok: false, code: 'unsupported' };
		if (password?.kind !== 'credentialTarget' || recovery?.kind !== 'credentialTarget') return { ok: false, code: 'no_pending_operation' };
		if (pendingRotations.has(accountId)) fail('behind', 'a key change is still open');
		const context = contextOf(source);
		const sourceSlot = hashOrNull(source.sourceWrapperHash);
		if (!sourceSlot) fail('context', 'the source credential has no wrapper');
		const keys = await openKeys(v, args.keys, v.keyPassword);
		amk = generateAMK();
		const passphrase = await derivePgpPassphrase(amk);
		const kit = await newWrapper(amk, args.phrase, { accountId, origin: args.origin, amkEpoch: context.sourceAmkEpoch + 1 });
		const locked = new Map<string, string>();
		for (const [fingerprintHex, key] of keys) locked.set(fingerprintHex, await relock(key, passphrase));
		const credentials = {
			password: await register(accountId, password, args.password, amk),
			recovery: await register(accountId, recovery, args.recovery, amk),
			opaqueParamsVersion: OPAQUE_PARAMS_VERSION,
			masterKeyId: b64encode(await deriveMasterKeyId(amk)),
			kitId: kit.kitId,
			kitWrapper: b64encode(kit.raw),
			keys: heldKeys(v).map(({ scope, keyVersion, fingerprintHex }) => ({ scope, keyVersion, encryptedPrivateKey: locked.get(fingerprintHex)! }))
		};
		const hashes = await hashesOf(credentials);
		const next = await heads.rotate(v, successor, {
			id: context.migrationId,
			amk,
			sourcePassword: { credential: b64decode(source.sourceRecordHash), slot: sourceSlot },
			targetPassword: { credential: hashes.passwordRecordHash, slot: hashes.passwordWrapperHash },
			sourceRecovery: { credential: hashOrNull(source.removedRecordHash), slot: hashOrNull(source.removedWrapperHash) },
			targetRecovery: { credential: await rotatedRecoveryHash(accountId, context, kit.kitId, hashes.recoveryRecordHash), slot: hashes.recoveryWrapperHash },
			pausedPasskeys: (source.removedPasskeys ?? []).map((p) => ({ credential: b64decode(p.credentialHash), slot: b64decode(p.wrapperHash) }))
		});
		const { head, mac, authoritySignature } = next.activation;
		const staged: StagedRotation = {
			...credentials,
			secretBundles: next.secretBundles.map((b) => ({ ...b, bundle: b64encode(b.bundle) })),
			head: b64encode(head),
			headMac: b64encode(mac),
			authoritySignature: b64encode(authoritySignature)
		};
		const digest = await rotationStagedDigest(accountId, context, { ...hashes, headHash: await headHash(head) });
		drop(accountId);
		pending.set(accountId, { migrationId: context.migrationId, kind: 'amk_rotation', digest, proved: null });
		return { ok: true, staged };
	} catch (err) {
		if (err instanceof RecoveryKitError) return { ok: false, code: 'rejected', message: err.message };
		return refused(err);
	} finally {
		amk?.fill(0);
		if (password) wipeOpaqueOperation(password);
		if (recovery) wipeOpaqueOperation(recovery);
	}
}

async function openRotated(password: Uint8Array, recovery: Uint8Array, staged: StagedRotation): Promise<Uint8Array> {
	const { masterKeyId } = staged;
	const amk = await openTarget(password, { ...staged.password, masterKeyId }, false);
	let same = false;
	try {
		const recovered = await openTarget(recovery, { ...staged.recovery, masterKeyId }, true);
		same = bytesEqual(amk, recovered);
		recovered.fill(0);
		if (!same) fail('context', 'the password and the recovery words open different master keys');
		return amk;
	} finally {
		if (!same) amk.fill(0);
	}
}

export async function handleRotationVerify(args: RotationVerifyArgs, heads: CredentialHeads): Promise<CredentialTargetVerifyResponse> {
	const { accountId, source, staged } = args;
	const password = takeTarget(accountId, args.operationId, false);
	const recovery = takeTarget(accountId, args.recoveryOperationId, true);
	let amk: Uint8Array | undefined;
	let kept = false;
	try {
		const v = vaults.get(accountId);
		if (!v) return { ok: false, code: 'locked' };
		const target = pending.get(accountId);
		if (!password?.exportKey || !recovery?.exportKey || target?.kind !== 'amk_rotation' || target.migrationId !== source.migration.migrationId) {
			return { ok: false, code: 'no_pending_operation' };
		}
		if (!v.masterKey) return { ok: false, code: 'unsupported' };
		if (pendingRotations.has(accountId)) fail('behind', 'a key change is still open');
		const context = contextOf(source);
		const head = b64decode(staged.head);
		const digest = await rotationStagedDigest(accountId, context, { ...(await hashesOf(staged)), headHash: await headHash(head) });
		if (!bytesEqual(digest, target.digest)) fail('context', 'the server returned another staged rotation');
		amk = await openRotated(password.exportKey, recovery.exportKey, staged);
		if (bytesEqual(v.masterKey, amk)) fail('context', 'the account master key is unchanged');
		const passphrase = await derivePgpPassphrase(amk);
		const keys = await openKeys(v, staged.keys, passphrase);
		await heads.verify(amk, accountId, head, b64decode(staged.headMac), staged.secretBundles.map((b) => ({ ...b, bundle: b64decode(b.bundle) })));
		const signer = keys.get(fingerprintHexOf(v.privateKey));
		if (!signer) fail('context', 'the current account key is missing');
		await roundTrip(signer);
		if (v.pq) await roundTrip(keys.get(v.pq.current.fingerprintHex)!);
		const proof = encodeProof(accountId, context, digest, b64decode(args.challenge));
		const signature = await signProof(proof, signer);
		target.rotated?.masterKey.fill(0);
		target.rotated = { masterKey: amk, staged, passphrase };
		v.replacing = true;
		kept = true;
		return { ok: true, proof: b64encode(proof), signature: b64encode(signature) };
	} catch (err) {
		return refused(err);
	} finally {
		if (!kept) amk?.fill(0);
		if (password) wipeOpaqueOperation(password);
		if (recovery) wipeOpaqueOperation(recovery);
	}
}

export async function handleRotationCommit({ accountId, migrationId }: CredentialTargetCommitArgs): Promise<CredentialTargetCommitResponse> {
	const v = vaults.get(accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (v.replacedBy === migrationId) return { ok: true, persisted: cachedRecords.has(accountId) };
	const target = pending.get(accountId);
	if (!target?.rotated || target.migrationId !== migrationId) return { ok: false, code: 'no_pending_operation' };
	const { masterKey, staged, passphrase } = target.rotated;
	pending.delete(accountId);
	adoptLocked(v.accountKeys, 'external', staged.keys);
	if (v.pq) adoptLocked(v.pq.keys, 'internal-pq', staged.keys);
	v.masterKey?.fill(0);
	const credential = {
		authScheme: 'opaque_v1' as const,
		wrappedMasterKey: staged.password.wrappedMasterKey,
		masterKeyId: staged.masterKeyId,
		opaqueParamsVersion: staged.opaqueParamsVersion
	};
	Object.assign(v, credential, {
		masterKey,
		keyPassword: passphrase,
		armoredEncryptedPrivateKey: v.accountKeys.get(fingerprintHexOf(v.privateKey))!.armoredEncrypted,
		wrapKey: undefined,
		headVerified: false,
		replacing: false,
		replacedBy: migrationId
	});
	const persisted = await persist(v, {
		accountId,
		email: v.email,
		...credential,
		armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey,
		...storedAccountKeys(v),
		updatedAt: Date.now()
	});
	broadcast({ type: 'vaultChanged', accountId, email: v.email });
	return { ok: true, persisted };
}
