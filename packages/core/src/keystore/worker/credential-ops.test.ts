// @vitest-environment node
import { ready, server } from '@serenity-kit/opaque';
import * as openpgp from 'openpgp';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SERVER_IDENTITY, base64UrlToBytes, clientIdentity, deriveMasterKeyId, derivePgpPassphrase } from '../opaque-params';
import { b64decode, b64encode, sha256 } from '../productkeys/encoding';
import { verifyTranscript } from '../productkeys/pgp';
import { parseHeadV2 } from '../productkeys/head';
import { buildSuccessor } from '../productkeys/successor';
import { verifyCommittedSecrets } from '../productkeys/committedSecrets';
import type { SuccessorInput, SuccessorOutput } from '../productkeys/successor';
import type { Stored } from '../productkeys/successor.fixture';
import { accountId, apply, converted, successorInput } from '../productkeys/successor.fixture';
import { onlineSecret } from '../recoverykit/phrase';
import { fail } from '../productkeys/errors';
import { credentialHash, PROOF_DOMAIN, recordHash, TARGET_CONFIG_DIGEST } from '../credential/statement';
import type { SourceCredential, StagedCredential, SuccessorState } from '../protocol';
import type { CredentialHeads } from './credential-ops';
import type { VaultState } from './state';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({ Api: class { static init() {} } }));
vi.mock('@protontech/crypto/srp', () => ({}));

const store = vi.hoisted(() => ({ records: [] as { authScheme: string; masterKeyId?: string }[], broken: false }));
vi.mock('../idb', () => ({
	getVault: async () => null,
	getAllVaults: async () => [],
	putVault: async (record: { authScheme: string }) => {
		if (store.broken) throw new DOMException('full', 'QuotaExceededError');
		store.records.push(record);
	},
	deleteVault: async () => undefined,
	clearAllVaults: async () => undefined,
	getAllAccountSlots: async () => [],
	putAccountSlot: async () => undefined,
	deleteAccountSlot: async () => undefined,
	clearAllAccountSlots: async () => undefined
}));

vi.stubGlobal('self', globalThis);
const ops = await import('./credential-ops');
const { openRecoveryVault } = await import('./recovery-vault');
const { handleOpaqueStartAuth, handleOpaqueFinishAuth, handleOpaqueCompleteRecoveryUnlock } = await import('./opaque-account');
const { cachedRecords, fingerprintHexOf, handleLock, vaults } = await import('./state');

const NEW_PASSWORD = 'marigold ferry lantern oxide';
const EMAIL = 'calloway@thelemail.test';
const toWire = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromWire = (wire: string) => b64encode(base64UrlToBytes(wire));
const identifiers = { client: clientIdentity(accountId, false), server: SERVER_IDENTITY };

let account: Awaited<ReturnType<typeof converted>>;
let source: SourceCredential;
let serverSetup: string;
let heads: CredentialHeads;
let built: SuccessorOutput;
let published: { store: Stored; settled: Partial<SuccessorInput> };
const challenge = b64encode(new Uint8Array(32).fill(6));

function sourceFor(kind: SourceCredential['migration']['kind']): SourceCredential {
	return {
		migration: {
			migrationId: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
			operationId: '9a3f7b52-6c1e-4d0b-b5f0-3a7e1c2d4f68',
			kind,
			sourceAuthEpoch: 2,
			sourceCredentialGeneration: 1,
			sourceSessionEpoch: 4,
			targetProfileId: 'opaque-current',
			targetConfigDigest: TARGET_CONFIG_DIGEST,
			targetServerKeyEpoch: 2
		},
		sourceRecordHash: b64encode(account.input.credentialHashes[0]),
		sourceWrapperHash: b64encode(account.input.slotHashes[0])
	};
}

async function openVault(change: Partial<VaultState> = {}): Promise<VaultState> {
	const amk = account.input.amk.slice();
	const passphrase = await derivePgpPassphrase(amk);
	const { privateKey } = await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: EMAIL }], format: 'object', config: { v6Keys: true } });
	const armored = (await openpgp.encryptKey({ privateKey, passphrase })).armor();
	const v = {
		accountId,
		email: EMAIL,
		authScheme: 'opaque_v1',
		wrappedMasterKey: 'c291cmNl',
		masterKeyId: b64encode(await deriveMasterKeyId(amk)),
		opaqueParamsVersion: 1,
		masterKey: amk,
		armoredEncryptedPrivateKey: armored,
		privateKey,
		keyPassword: passphrase,
		accountKeys: new Map(),
		keyVersion: 1,
		aliasKeys: new Map(),
		aliasCurrent: new Map(),
		...change
	} as VaultState;
	vaults.set(accountId, v);
	return v;
}

async function stage(successor = true): Promise<StagedCredential> {
	const start = source.migration.kind === 'srp_to_opaque' ? await ops.handleCredentialUpgradeStart({ accountId, password: NEW_PASSWORD }) : await ops.handleCredentialTargetStart({ accountId, password: NEW_PASSWORD });
	if (!start.ok) throw new Error(start.code);
	const { registrationResponse } = server.createRegistrationResponse({ serverSetup, userIdentifier: accountId, registrationRequest: toWire(start.registrationRequest) });
	const res = await ops.handleCredentialTargetStage(
		{ accountId, operationId: start.operationId, registrationResponse: fromWire(registrationResponse), source, ...(successor ? { successor: {} as SuccessorState } : {}) },
		heads
	);
	if (!res.ok) throw new Error(res.code);
	return res.staged;
}

async function signIn(staged: StagedCredential, password = NEW_PASSWORD): Promise<string> {
	const start = await handleOpaqueStartAuth({ password, email: EMAIL });
	const { loginResponse } = server.startLogin({ serverSetup, userIdentifier: accountId, registrationRecord: toWire(staged.opaqueRecord), startLoginRequest: toWire(start.ke1), identifiers });
	const finish = await handleOpaqueFinishAuth({ operationId: start.operationId, accountId, ke2: fromWire(loginResponse) });
	if (!finish.ok) throw new Error(finish.code);
	return start.operationId;
}

async function verify(staged: StagedCredential, returned = staged, secretBundles = account.store.secretBundles) {
	return ops.handleCredentialTargetVerify({ accountId, operationId: await signIn(staged), source, staged: returned, secretBundles, challenge }, heads);
}

function flipped(b64: string): string {
	const bytes = b64decode(b64);
	bytes[bytes.length - 1] ^= 1;
	return b64encode(bytes);
}

beforeAll(async () => {
	await ready;
	serverSetup = server.createSetup();
	account = await converted();
	heads = {
		build: async (_v, _state, migration) => {
			built = (await buildSuccessor(successorInput(account, published.store, { ...published.settled, migration })))!;
			return built.activation;
		},
		rotate: async () => {
			throw new Error('unused');
		},
		verify: verifyCommittedSecrets
	};
}, 60_000);

beforeEach(() => {
	handleLock({ accountId });
	vaults.clear();
	cachedRecords.clear();
	store.records.length = 0;
	store.broken = false;
	published = { store: account.store, settled: {} };
	source = sourceFor('password_change');
});

vi.setConfig({ testTimeout: 60_000 });

describe('credential migration in the keystore', () => {
	it('stages, proves from the returned bytes and commits a password change', async () => {
		const v = await openVault();
		cachedRecords.set(accountId, { accountId, email: EMAIL, authScheme: 'opaque_v1', wrappedMasterKey: 'c291cmNl', armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey, updatedAt: 1 });
		const staged = await stage();
		expect(staged.encryptedPrivateKey).toBeUndefined();
		const head = parseHeadV2(b64decode(staged.head!));
		expect(head.migrationId).toBe(source.migration.migrationId);
		expect(head.credentialDescriptorHashes).toEqual([await recordHash(b64decode(staged.opaqueRecord))]);
		expect(head.slotDescriptorHashes).toEqual([await sha256(b64decode(staged.wrappedMasterKey))]);
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: false, code: 'no_pending_operation' });

		const proved = await verify(staged);
		if (!proved.ok) throw new Error(proved.code);
		await expect(verifyTranscript(PROOF_DOMAIN, b64decode(proved.proof), b64decode(proved.signature), v.privateKey.toPublic())).resolves.toBeUndefined();
		expect(v.wrappedMasterKey).toBe('c291cmNl');

		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: true, persisted: true });
		expect(v.wrappedMasterKey).toBe(staged.wrappedMasterKey);
		expect(v.masterKey).toEqual(account.input.amk);
		expect(store.records.at(-1)).toMatchObject({ authScheme: 'opaque_v1', wrappedMasterKey: staged.wrappedMasterKey });
	});

	it('refuses to prove any state the server altered and leaves the source credential in place', { timeout: 20_000 }, async () => {
		const v = await openVault();
		const staged = await stage();
		const altered: [string, StagedCredential][] = [
			['wrapper', { ...staged, wrappedMasterKey: flipped(staged.wrappedMasterKey) }],
			['record', { ...staged, opaqueRecord: flipped(staged.opaqueRecord) }],
			['master key id', { ...staged, masterKeyId: flipped(staged.masterKeyId) }],
			['head', { ...staged, head: flipped(staged.head!) }],
			['missing head', { ...staged, head: undefined }],
			['head mac', { ...staged, headMac: flipped(staged.headMac!) }]
		];
		for (const [name, returned] of altered) {
			expect(await verify(staged, returned), name).toMatchObject({ ok: false, code: 'rejected' });
		}
		expect(await verify(staged, staged, account.store.secretBundles.slice(1))).toMatchObject({ ok: false, code: 'rejected' });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: false, code: 'no_pending_operation' });
		expect(v.wrappedMasterKey).toBe('c291cmNl');
		expect(store.records).toHaveLength(0);
		expect(await verify(staged)).toMatchObject({ ok: true });
	});

	it('refuses a wrapper that was already wrong when it was staged', async () => {
		const v = await openVault();
		const other = await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: EMAIL }], format: 'object', config: { v6Keys: true } });
		v.privateKey = other.privateKey;
		expect(await verify(await stage(false))).toMatchObject({ ok: false, code: 'rejected' });
	});

	it('refuses a password that is not the staged one', async () => {
		await openVault();
		await expect(signIn(await stage(), 'not the new password')).rejects.toThrow('invalid_credentials');
	});

	it('refuses a password source without a wrapper', async () => {
		await openVault();
		source.sourceWrapperHash = undefined;
		await expect(stage()).rejects.toThrow('rejected');
	});

	it('refuses a profile this client does not pin', async () => {
		await openVault();
		source.migration.targetConfigDigest = b64encode(new Uint8Array(32));
		await expect(stage()).rejects.toThrow('rejected');
		source = sourceFor('password_change');
		source.migration.targetProfileId = 'opaque-next';
		await expect(stage()).rejects.toThrow('rejected');
	});

	it('moves an SRP account to a master key only on commit', async () => {
		source = { ...sourceFor('srp_to_opaque'), sourceWrapperHash: undefined };
		const v = await openVault({ authScheme: 'srp_v1', masterKey: undefined, wrappedMasterKey: undefined, masterKeyId: undefined, srpSalt: 'c2FsdA==', keySalt: 'c2FsdA==', keyPassword: 'legacy' });
		const staged = await stage(false);
		expect(staged.head).toBeUndefined();
		const reopened = await openpgp.readPrivateKey({ armoredKey: staged.encryptedPrivateKey! });
		expect(fingerprintHexOf(reopened)).toBe(fingerprintHexOf(v.privateKey));
		expect(await verify(staged)).toMatchObject({ ok: true });
		expect(v).toMatchObject({ authScheme: 'srp_v1', masterKey: undefined });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: true, persisted: true });
		expect(v.authScheme).toBe('opaque_v1');
		expect(b64encode(await deriveMasterKeyId(v.masterKey!))).toBe(staged.masterKeyId);
		expect(v.srpSalt).toBeUndefined();
		expect(store.records.at(-1)).toMatchObject({ authScheme: 'opaque_v1', masterKeyId: staged.masterKeyId });
	});

	it('forgets a proved credential when the vault locks or the migration is dropped', async () => {
		await openVault();
		expect(await verify(await stage())).toMatchObject({ ok: true });
		ops.handleCredentialTargetAbandon({ accountId });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: false, code: 'no_pending_operation' });
		expect(await verify(await stage())).toMatchObject({ ok: true });
		handleLock({ accountId });
		await openVault();
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: false, code: 'no_pending_operation' });
	});

	it('keeps the new credential in memory when the browser cannot store it', async () => {
		const v = await openVault();
		cachedRecords.set(accountId, { accountId, email: EMAIL, authScheme: 'opaque_v1', armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey, updatedAt: 1 });
		const staged = await stage();
		await verify(staged);
		store.broken = true;
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: source.migration.migrationId })).toEqual({ ok: true, persisted: false });
		expect(v.wrappedMasterKey).toBe(staged.wrappedMasterKey);
		expect(cachedRecords.has(accountId)).toBe(false);
	});
});

const PHRASE = `${'abandon '.repeat(23)}art`;
const KIT = '5b1d7c1e-8f3a-4c62-9e0b-7a4d2f6c8b15';
const recovery = { client: clientIdentity(accountId, true), server: SERVER_IDENTITY };

async function register(start: Awaited<ReturnType<typeof ops.handleCredentialEnrollStart>>, successor = true): Promise<StagedCredential> {
	if (!start.ok) throw new Error(start.code);
	const { registrationResponse } = server.createRegistrationResponse({ serverSetup, userIdentifier: accountId, registrationRequest: toWire(start.registrationRequest) });
	const res = await ops.handleCredentialTargetStage(
		{ accountId, operationId: start.operationId, registrationResponse: fromWire(registrationResponse), source, ...(successor ? { successor: {} as SuccessorState } : {}) },
		heads
	);
	if (!res.ok) throw new Error('message' in res ? res.message : res.code);
	return res.staged;
}

async function recoveryLogin(staged: StagedCredential, phrase = PHRASE): Promise<string> {
	const start = await handleOpaqueStartAuth({ phrase, email: EMAIL });
	const { loginResponse } = server.startLogin({ serverSetup, userIdentifier: accountId, registrationRecord: toWire(staged.opaqueRecord), startLoginRequest: toWire(start.ke1), identifiers: recovery });
	const finish = await handleOpaqueFinishAuth({ operationId: start.operationId, accountId, ke2: fromWire(loginResponse) });
	if (!finish.ok) throw new Error(finish.code);
	return start.operationId;
}

function enrolment(): SourceCredential {
	const base = sourceFor('recovery_enroll');
	return { migration: { ...base.migration, sourceRecoveryEpoch: 1, kitId: KIT }, sourceRecordHash: '', sourceWrapperHash: undefined };
}

async function enrol(change: Partial<SourceCredential> = {}): Promise<StagedCredential> {
	source = { ...enrolment(), ...change };
	return register(await ops.handleCredentialEnrollStart({ accountId, phrase: PHRASE }));
}

const migrationId = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';
const verifyWith = (operationId: string, staged: StagedCredential, secretBundles = account.store.secretBundles) =>
	ops.handleCredentialTargetVerify({ accountId, operationId, source, staged, secretBundles, challenge }, heads);

describe('recovery credentials in the keystore', () => {
	it('adds a kit credential beside the password and leaves the vault alone', async () => {
		const v = await openVault();
		const staged = await enrol();
		const head = parseHeadV2(b64decode(staged.head!));
		const committed = await credentialHash(accountId, { ...source.migration, targetConfigDigest: b64decode(TARGET_CONFIG_DIGEST) }, await recordHash(b64decode(staged.opaqueRecord)));
		expect(head.credentialDescriptorHashes.map(b64encode).sort()).toEqual([account.input.credentialHashes[0], committed].map(b64encode).sort());
		expect(head.authEpoch).toBe(account.input.scope.authEpoch);

		expect(await verifyWith(await recoveryLogin(staged), staged)).toMatchObject({ ok: true });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId })).toEqual({ ok: true, persisted: true });
		expect(v.wrappedMasterKey).toBe('c291cmNl');
		expect(v.masterKey).toEqual(account.input.amk);
		expect(store.records).toHaveLength(0);
	});

	it('replaces an older phrase that has no wrapper and adds the first recovery slot', async () => {
		await openVault();
		const [password] = account.input.credentialHashes;
		const [slot] = account.input.slotHashes;
		const older = new Uint8Array(32).fill(9);
		published.settled = { credentialHashes: [password, older], slotHashes: [slot] };
		const staged = await enrol({ sourceRecordHash: b64encode(older) });
		const head = parseHeadV2(b64decode(staged.head!));
		const committed = await credentialHash(accountId, { ...source.migration, targetConfigDigest: b64decode(TARGET_CONFIG_DIGEST) }, await recordHash(b64decode(staged.opaqueRecord)));
		expect(head.credentialDescriptorHashes.map(b64encode).sort()).toEqual([password, committed].map(b64encode).sort());
		expect(head.slotDescriptorHashes.map(b64encode).sort()).toEqual([slot, await sha256(b64decode(staged.wrappedMasterKey))].map(b64encode).sort());

		expect(await verifyWith(await recoveryLogin(staged), staged)).toMatchObject({ ok: true });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId })).toEqual({ ok: true, persisted: true });
	});

	it('refuses a recovery wrapper without its credential', async () => {
		await openVault();
		await expect(enrol({ sourceWrapperHash: b64encode(account.input.slotHashes[0]) })).rejects.toThrow('the source wrapper has no credential');
	});

	it('does not accept a password login as proof of the phrase', async () => {
		await openVault();
		const staged = await enrol();
		const start = await handleOpaqueStartAuth({ password: onlineSecret(PHRASE), email: EMAIL });
		const { loginResponse } = server.startLogin({ serverSetup, userIdentifier: accountId, registrationRecord: toWire(staged.opaqueRecord), startLoginRequest: toWire(start.ke1), identifiers: recovery });
		expect(await handleOpaqueFinishAuth({ operationId: start.operationId, accountId, ke2: fromWire(loginResponse) })).toMatchObject({ ok: false });
	});

	it('refuses to stage an ordinary password as a kit', async () => {
		await openVault();
		source = enrolment();
		await expect(register(await ops.handleCredentialTargetStart({ accountId, password: NEW_PASSWORD }))).rejects.toThrow('unsupported');
	});

	it('recovers on a device without a vault, resets the password and forgets the keys', async () => {
		await openVault();
		const kit = await enrol();
		const enrolled = parseHeadV2(b64decode(kit.head!));
		const [password, kitHash] = enrolled.credentialDescriptorHashes;
		const [slot, kitSlot] = enrolled.slotDescriptorHashes;
		published = {
			store: apply(account.store, built),
			settled: {
				scope: { ...account.input.scope, stateRevision: 2, recoveryEpoch: 2 },
				credentialHashes: enrolled.credentialDescriptorHashes,
				slotHashes: enrolled.slotDescriptorHashes
			}
		};
		const operationId = await recoveryLogin(kit);
		const armored = vaults.get(accountId)!.armoredEncryptedPrivateKey;
		vaults.clear();
		expect(await ops.handleCredentialResetStart({ accountId, password: NEW_PASSWORD })).toEqual({ ok: false, code: 'locked' });

		const unlocked = await handleOpaqueCompleteRecoveryUnlock({ operationId, encryptedPrivateKey: armored, wrappedMasterKey: kit.wrappedMasterKey, resetTokenExpiresInSeconds: 600 });
		expect(unlocked).toEqual({ ok: true });
		expect(vaults.size).toBe(0);

		const base = sourceFor('recovery_reset');
		source = {
			migration: { ...base.migration, sourceRecoveryEpoch: 2 },
			sourceRecordHash: b64encode(password),
			sourceWrapperHash: b64encode(slot),
			removedRecordHash: b64encode(kitHash),
			removedWrapperHash: b64encode(kitSlot),
			removedKitId: KIT
		};
		const staged = await register(await ops.handleCredentialResetStart({ accountId, password: NEW_PASSWORD }));
		const head = parseHeadV2(b64decode(staged.head!));
		expect(head).toMatchObject({ authEpoch: account.input.scope.authEpoch + 1, recoveryEpoch: 3 });
		expect(head.credentialDescriptorHashes).toEqual([await recordHash(b64decode(staged.opaqueRecord))]);
		expect(await verifyWith(await signIn(staged), staged)).toMatchObject({ ok: true });
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId })).toEqual({ ok: true, persisted: true });
		expect(await ops.handleCredentialResetStart({ accountId, password: NEW_PASSWORD })).toEqual({ ok: false, code: 'locked' });
		expect(vaults.size).toBe(0);
		expect(store.records).toHaveLength(0);
	});

	it('stages a reset without a head when the head is behind the keys, and nothing else', async () => {
		const behind = { ...heads, build: async () => fail('behind', 'the head is behind the keys') } as CredentialHeads;
		const current = heads;
		heads = behind;
		try {
			const v = await openVault();
			source = enrolment();
			await expect(register(await ops.handleCredentialEnrollStart({ accountId, phrase: PHRASE }))).rejects.toThrow('behind');
			openRecoveryVault({ ...v, masterKey: v.masterKey!.slice() }, 600);
			const base = sourceFor('recovery_reset');
			source = { ...base, migration: { ...base.migration, sourceRecoveryEpoch: 1 } };
			expect((await register(await ops.handleCredentialResetStart({ accountId, password: NEW_PASSWORD }))).head).toBeUndefined();
		} finally {
			heads = current;
		}
	});

	it('drops recovered keys once the reset grant has run out', async () => {
		const v = await openVault();
		openRecoveryVault(v, 0);
		expect(await ops.handleCredentialResetStart({ accountId, password: NEW_PASSWORD })).toEqual({ ok: false, code: 'locked' });
	});
});
