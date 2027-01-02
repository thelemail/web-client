// @vitest-environment node
import { ready, server } from '@serenity-kit/opaque';
import * as openpgp from 'openpgp';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyCommittedSecrets } from '../productkeys/committedSecrets';
import { b64decode, b64encode } from '../productkeys/encoding';
import { parseHeadV2 } from '../productkeys/head';
import { verifyTranscript } from '../productkeys/pgp';
import { buildSuccessor } from '../productkeys/successor';
import { accountId, converted, keyPassword, mailKey, successorInput } from '../productkeys/successor.fixture';
import { PROOF_DOMAIN, TARGET_CONFIG_DIGEST } from '../credential/statement';
import { SERVER_IDENTITY, base64UrlToBytes, clientIdentity, deriveMasterKeyId } from '../opaque-params';
import type { LockedAccountKey, SourceCredential, StagedRotation, SuccessorState } from '../protocol';
import { unwrapAmk } from '../recoverykit/format';
import { decodePhrase } from '../recoverykit/phrase';
import type { CredentialHeads } from './credential-ops';
import type { AccountKeyEntry, VaultState } from './state';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({ Api: class { static init() {} } }));
vi.mock('@protontech/crypto/srp', () => ({}));

const store = vi.hoisted(() => ({ records: [] as Record<string, unknown>[], broken: false }));
vi.mock('../idb', () => ({
	getVault: async () => null,
	getAllVaults: async () => [],
	putVault: async (record: Record<string, unknown>) => {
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
const { handleRotationCommit, handleRotationStage, handleRotationVerify } = await import('./rotation-ops');
const { handleOpaqueStartAuth, handleOpaqueFinishAuth } = await import('./opaque-account');
const { awaitsHeadCheck } = await import('./account-head');
const { cachedRecords, fingerprintHexOf, handleLock, pendingRotations, vaults } = await import('./state');

const PASSWORD = 'marigold ferry lantern oxide';
const PHRASE = `${'abandon '.repeat(23)}art`;
const EMAIL = 'calloway@thelemail.test';
const MIGRATION = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';
const toWire = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromWire = (wire: string) => b64encode(base64UrlToBytes(wire));
const challenge = b64encode(new Uint8Array(32).fill(6));

let account: Awaited<ReturnType<typeof converted>>;
let serverSetup: string;
let source: SourceCredential;
let heads: CredentialHeads;
let keys: LockedAccountKey[];

async function entryOf(key: openpgp.PrivateKey, keyVersion: number): Promise<AccountKeyEntry> {
	const privateKey = await openpgp.decryptKey({ privateKey: key, passphrase: keyPassword });
	return { keyVersion, fingerprintHex: fingerprintHexOf(key), privateKey, armoredEncrypted: key.armor() };
}

async function openVault(): Promise<VaultState> {
	const entries = await Promise.all(account.keys.map((k, i) => entryOf(k, i + 1)));
	const current = entries[entries.length - 1];
	const v: VaultState = {
		accountId,
		email: EMAIL,
		authScheme: 'opaque_v1',
		wrappedMasterKey: 'c291cmNl',
		masterKeyId: b64encode(await deriveMasterKeyId(account.input.amk)),
		opaqueParamsVersion: 1,
		masterKey: account.input.amk.slice(),
		armoredEncryptedPrivateKey: current.armoredEncrypted,
		privateKey: current.privateKey,
		keyPassword,
		accountKeys: new Map(entries.map((e) => [e.fingerprintHex, e])),
		keyVersion: current.keyVersion,
		aliasKeys: new Map(),
		aliasCurrent: new Map(),
		headVerified: true
	};
	vaults.set(accountId, v);
	keys = entries.map((e) => ({ scope: 'external', keyVersion: e.keyVersion, encryptedPrivateKey: e.armoredEncrypted }));
	return v;
}

async function registration(start: Awaited<ReturnType<typeof ops.handleCredentialTargetStart>>) {
	if (!start.ok) throw new Error(start.code);
	const { registrationResponse } = server.createRegistrationResponse({ serverSetup, userIdentifier: accountId, registrationRequest: toWire(start.registrationRequest) });
	return { operationId: start.operationId, registrationResponse: fromWire(registrationResponse) };
}

async function stageWith(phrase = PHRASE) {
	const password = await registration(await ops.handleCredentialTargetStart({ accountId, password: PASSWORD }));
	const recovery = await registration(await ops.handleCredentialEnrollStart({ accountId, phrase: PHRASE }));
	return handleRotationStage({ accountId, source, password, recovery, phrase, origin: 'https://auth.thelemail.test', keys, successor: {} as SuccessorState }, heads);
}

async function stage(): Promise<StagedRotation> {
	const res = await stageWith();
	if (!res.ok) throw new Error('message' in res ? res.message : res.code);
	return res.staged;
}

async function signIn(secret: { password: string } | { phrase: string }, record: string): Promise<string> {
	const identifiers = { client: clientIdentity(accountId, 'phrase' in secret), server: SERVER_IDENTITY };
	const start = await handleOpaqueStartAuth({ ...secret, email: EMAIL });
	const { loginResponse } = server.startLogin({ serverSetup, userIdentifier: accountId, registrationRecord: toWire(record), startLoginRequest: toWire(start.ke1), identifiers });
	const finish = await handleOpaqueFinishAuth({ operationId: start.operationId, accountId, ke2: fromWire(loginResponse) });
	if (!finish.ok) throw new Error(finish.code);
	return start.operationId;
}

async function verify(staged: StagedRotation, returned = staged) {
	const recoveryOperationId = await signIn({ phrase: PHRASE }, staged.recovery.opaqueRecord);
	const operationId = await signIn({ password: PASSWORD }, staged.password.opaqueRecord);
	return handleRotationVerify({ accountId, source, operationId, recoveryOperationId, staged: returned, challenge }, heads);
}

const commit = () => handleRotationCommit({ accountId, migrationId: MIGRATION });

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
		build: async () => {
			throw new Error('unused');
		},
		rotate: async (_v, _state, rotation) => (await buildSuccessor(successorInput(account, account.store, { rotation })))!,
		verify: verifyCommittedSecrets
	};
}, 60_000);

beforeEach(async () => {
	handleLock({ accountId });
	vaults.clear();
	cachedRecords.clear();
	pendingRotations.clear();
	store.records.length = 0;
	store.broken = false;
	source = {
		migration: {
			migrationId: MIGRATION,
			operationId: '9a3f7b52-6c1e-4d0b-b5f0-3a7e1c2d4f68',
			kind: 'amk_rotation',
			sourceAuthEpoch: 2,
			sourceCredentialGeneration: 1,
			sourceSessionEpoch: 4,
			sourceRecoveryEpoch: 1,
			sourceAmkEpoch: 1,
			targetProfileId: 'opaque-current',
			targetConfigDigest: TARGET_CONFIG_DIGEST,
			targetServerKeyEpoch: 2
		},
		sourceRecordHash: b64encode(account.input.credentialHashes[0]),
		sourceWrapperHash: b64encode(account.input.slotHashes[0])
	};
});

vi.setConfig({ testTimeout: 60_000 });

describe('replacing the account master key', () => {
	it('changes nothing until it is proved and committed, then swaps the whole vault', { timeout: 20_000 }, async () => {
		const v = await openVault();
		const before = new Map([...v.accountKeys].map(([fp, e]) => [fp, e.armoredEncrypted]));
		const staged = await stage();
		expect(parseHeadV2(b64decode(staged.head))).toMatchObject({ migrationId: MIGRATION, amkEpoch: 2, recoveryEpoch: 2 });
		expect(staged.keys.map((k) => k.keyVersion).sort()).toEqual([1, 2]);
		expect(await commit()).toEqual({ ok: false, code: 'no_pending_operation' });

		const proved = await verify(staged);
		if (!proved.ok) throw new Error('message' in proved ? proved.message : proved.code);
		await expect(verifyTranscript(PROOF_DOMAIN, b64decode(proved.proof), b64decode(proved.signature), v.privateKey.toPublic())).resolves.toBeUndefined();
		expect(v.masterKey).toEqual(account.input.amk);
		for (const cmd of ['prepareKeyRotation', 'reformatKeyWithUids'] as const) expect(awaitsHeadCheck(cmd, { accountId })).toBe(true);
		expect(await ops.handleCredentialTargetCommit({ accountId, migrationId: MIGRATION })).toEqual({ ok: false, code: 'no_pending_operation' });

		expect(await commit()).toEqual({ ok: true, persisted: true });
		expect(v.masterKey).not.toEqual(account.input.amk);
		expect(b64encode(await deriveMasterKeyId(v.masterKey!))).toBe(staged.masterKeyId);
		expect(await unwrapAmk(decodePhrase(PHRASE), b64decode(staged.kitWrapper))).toEqual(v.masterKey);
		expect(v).toMatchObject({ wrappedMasterKey: staged.password.wrappedMasterKey, masterKeyId: staged.masterKeyId, headVerified: false });
		for (const [fp, entry] of v.accountKeys) {
			expect(entry.armoredEncrypted).not.toBe(before.get(fp));
			const locked = await openpgp.readPrivateKey({ armoredKey: entry.armoredEncrypted });
			await expect(openpgp.decryptKey({ privateKey: locked, passphrase: keyPassword })).rejects.toThrow();
			await expect(openpgp.decryptKey({ privateKey: locked, passphrase: v.keyPassword })).resolves.toBeDefined();
		}
		expect(await commit()).toEqual({ ok: true, persisted: true });
		expect(store.records).toHaveLength(1);
		expect(store.records[0]).toMatchObject({ masterKeyId: staged.masterKeyId, armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey });
		expect(store.records[0]).not.toHaveProperty('wrappedPrivateKey');
	});

	it('refuses to prove anything the server changed', { timeout: 40_000 }, async () => {
		const v = await openVault();
		const staged = await stage();
		const altered: [string, StagedRotation][] = [
			['password wrapper', { ...staged, password: { ...staged.password, wrappedMasterKey: flipped(staged.password.wrappedMasterKey) } }],
			['recovery record', { ...staged, recovery: { ...staged.recovery, opaqueRecord: flipped(staged.recovery.opaqueRecord) } }],
			['master key id', { ...staged, masterKeyId: flipped(staged.masterKeyId) }],
			['kit wrapper', { ...staged, kitWrapper: flipped(staged.kitWrapper) }],
			['missing key', { ...staged, keys: staged.keys.slice(1) }],
			['old key', { ...staged, keys: keys }],
			['bundle', { ...staged, secretBundles: staged.secretBundles.map((b) => ({ ...b, bundle: staged.secretBundles[0].bundle })) }],
			['missing bundle', { ...staged, secretBundles: staged.secretBundles.slice(1) }],
			['head', { ...staged, head: flipped(staged.head) }],
			['head mac', { ...staged, headMac: flipped(staged.headMac) }]
		];
		for (const [name, returned] of altered) expect(await verify(staged, returned), name).toMatchObject({ ok: false, code: 'rejected' });
		expect(await commit()).toEqual({ ok: false, code: 'no_pending_operation' });
		expect(v.masterKey).toEqual(account.input.amk);
		expect(await verify(staged)).toMatchObject({ ok: true });
	});

	it('refuses two logins with the same credential', async () => {
		await openVault();
		const staged = await stage();
		const first = await signIn({ password: PASSWORD }, staged.password.opaqueRecord);
		const second = await signIn({ password: PASSWORD }, staged.password.opaqueRecord);
		expect(await handleRotationVerify({ accountId, source, operationId: first, recoveryOperationId: second, staged, challenge }, heads)).toEqual({ ok: false, code: 'no_pending_operation' });
	});

	it('refuses keys that are missing, foreign or still changing', async () => {
		await openVault();
		const held = keys;
		keys = held.slice(1);
		expect(await stageWith()).toMatchObject({ ok: false, code: 'rejected' });
		keys = [...held, { scope: 'external', keyVersion: 3, encryptedPrivateKey: (await mailKey(3)).armor() }];
		expect(await stageWith()).toMatchObject({ ok: false, code: 'rejected' });
		keys = held;
		expect(await stageWith('abandon ability')).toMatchObject({ ok: false, code: 'rejected' });
		pendingRotations.set(accountId, {} as never);
		expect(await stageWith()).toMatchObject({ ok: false, code: 'rejected' });
	});

	it('leaves a released key behind', async () => {
		const v = await openVault();
		const gone = [...v.accountKeys.values()].find((e) => e.keyVersion === 1)!;
		v.releasedKeys = new Map([[gone.fingerprintHex, 1]]);
		keys = keys.filter((k) => k.keyVersion !== 1);
		expect(await verify(await stage())).toMatchObject({ ok: true });
		expect(await commit()).toMatchObject({ ok: true });
		expect([...v.accountKeys.values()].map((e) => e.keyVersion)).toEqual([2]);
	});

	it('forgets a proved rotation when it is dropped or the vault locks', async () => {
		await openVault();
		expect(await verify(await stage())).toMatchObject({ ok: true });
		ops.handleCredentialTargetAbandon({ accountId });
		expect(awaitsHeadCheck('prepareKeyRotation', { accountId })).toBe(false);
		expect(await commit()).toEqual({ ok: false, code: 'no_pending_operation' });
		expect(await verify(await stage())).toMatchObject({ ok: true });
		handleLock({ accountId });
		await openVault();
		expect(await commit()).toEqual({ ok: false, code: 'no_pending_operation' });
	});

	it('keeps the new master key in memory when the browser cannot store it', async () => {
		const v = await openVault();
		const staged = await stage();
		await verify(staged);
		store.broken = true;
		expect(await commit()).toEqual({ ok: true, persisted: false });
		expect(v.masterKeyId).toBe(staged.masterKeyId);
		expect(cachedRecords.has(accountId)).toBe(false);
	});
});
