// @vitest-environment node
import * as openpgp from 'openpgp';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePasskeyDescriptor, passkeyHash } from '../credential/passkey';
import { PROOF_DOMAIN } from '../credential/statement';
import { deriveMasterKeyId, derivePgpPassphrase } from '../opaque-params';
import { b64decode, b64encode, sha256 } from '../productkeys/encoding';
import { verifyCommittedSecrets } from '../productkeys/committedSecrets';
import { parseHeadV2 } from '../productkeys/head';
import { verifyTranscript } from '../productkeys/pgp';
import { buildSuccessor } from '../productkeys/successor';
import { accountId, converted, successorInput } from '../productkeys/successor.fixture';
import type { PasskeyMigration, PasskeyUnlockArgs, StagedPasskey, SuccessorState } from '../protocol';
import type { CredentialHeads } from './credential-ops';
import type { VaultState } from './state';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({ Api: class { static init() {} } }));
vi.mock('@protontech/crypto/srp', () => ({}));

const saved = vi.hoisted(() => [] as object[]);
vi.mock('../idb', () => ({
	getVault: async () => null,
	getAllVaults: async () => [],
	putVault: async (record: object) => void saved.push(record),
	deleteVault: async () => undefined,
	clearAllVaults: async () => undefined,
	getAllAccountSlots: async () => [],
	putAccountSlot: async () => undefined,
	deleteAccountSlot: async () => undefined,
	clearAllAccountSlots: async () => undefined
}));

vi.stubGlobal('self', globalThis);
const ops = await import('./passkey-ops');
const { handleLock, vaults } = await import('./state');
const { encodePasskeyDescriptor } = await import('../credential/passkey');

const EMAIL = 'calloway@thelemail.test';
const RP = 'auth.thelemail.test';
const challenge = b64encode(new Uint8Array(32).fill(6));
const prf = (n = 7) => new Uint8Array(32).fill(n);

const migration: PasskeyMigration = {
	migrationId: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
	operationId: '9a3f7b52-6c1e-4d0b-b5f0-3a7e1c2d4f68',
	kind: 'passkey_enroll',
	sourceAuthEpoch: 2,
	sourceCredentialGeneration: 1,
	sourceSessionEpoch: 4
};
const slotId = '5b1d7c1e-8f3a-4c62-9e0b-7a4d2f6c8b15';
const passkey = {
	webauthnCredentialId: b64encode(new Uint8Array(20).fill(3)),
	publicKeyHash: b64encode(new Uint8Array(32).fill(4)),
	prfInput: b64encode(new Uint8Array(32).fill(5))
};

let account: Awaited<ReturnType<typeof converted>>;
let heads: CredentialHeads;
let published: { credentialHashes?: Uint8Array[]; slotHashes?: Uint8Array[] };
let armored: string;

async function open(): Promise<VaultState> {
	const amk = account.input.amk.slice();
	const passphrase = await derivePgpPassphrase(amk);
	const privateKey = await openpgp.decryptKey({ privateKey: await openpgp.readPrivateKey({ armoredKey: armored }), passphrase });
	const v = {
		accountId,
		email: EMAIL,
		authScheme: 'opaque_v1',
		masterKeyId: b64encode(await deriveMasterKeyId(amk)),
		opaqueParamsVersion: 1,
		masterKey: amk,
		armoredEncryptedPrivateKey: armored,
		privateKey,
		keyPassword: passphrase,
		accountKeys: new Map(),
		keyVersion: 1,
		aliasKeys: new Map(),
		aliasCurrent: new Map()
	} as unknown as VaultState;
	vaults.set(accountId, v);
	return v;
}

const state = () => ({ scope: account.input.scope }) as unknown as SuccessorState;

async function stage(output = prf()): Promise<StagedPasskey> {
	const res = await ops.handlePasskeyStage({ accountId, migration: { ...migration, slotId, rpId: RP }, passkey, prfOutput: output, successor: state() }, heads);
	if (!res.ok) throw new Error('message' in res ? res.message : res.code);
	return res.staged;
}

function descriptor(change: object = {}): string {
	return b64encode(
		encodePasskeyDescriptor({
			accountId,
			credentialId: migration.migrationId,
			slotId,
			rpId: RP,
			webauthnCredentialId: b64decode(passkey.webauthnCredentialId),
			publicKeyHash: b64decode(passkey.publicKeyHash),
			prfInput: b64decode(passkey.prfInput),
			...change
		})
	);
}

const verify = (staged: StagedPasskey, change: { prfOutput?: Uint8Array<ArrayBuffer>; descriptor?: string } = {}) =>
	ops.handlePasskeyVerify(
		{ accountId, migration, descriptor: descriptor(), staged, prfOutput: prf(), secretBundles: account.store.secretBundles, challenge, ...change },
		heads
	);

const unlock = (staged: StagedPasskey, change: Partial<PasskeyUnlockArgs> = {}) =>
	ops.handlePasskeyUnlock({
		accountId,
		email: EMAIL,
		rpId: RP,
		webauthnCredentialId: passkey.webauthnCredentialId,
		prfInput: passkey.prfInput,
		prfOutput: prf(),
		descriptor: descriptor(),
		wrapper: staged.wrapper!,
		masterKeyId: staged.masterKeyId,
		encryptedPrivateKey: armored,
		...change
	});

function flipped(b64: string): string {
	const bytes = b64decode(b64);
	bytes[bytes.length - 1] ^= 1;
	return b64encode(bytes);
}

beforeAll(async () => {
	account = await converted();
	const { privateKey } = await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: EMAIL }], format: 'object', config: { v6Keys: true } });
	armored = (await openpgp.encryptKey({ privateKey, passphrase: await derivePgpPassphrase(account.input.amk) })).armor();
	heads = {
		build: async (_v, _state, change) => (await buildSuccessor(successorInput(account, account.store, { ...published, migration: change })))!.activation,
		rotate: async () => {
			throw new Error('unused');
		},
		verify: verifyCommittedSecrets
	};
}, 60_000);

beforeEach(() => {
	handleLock({ accountId });
	vaults.clear();
	saved.length = 0;
	published = {};
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

describe('passkey slots in the keystore', () => {
	it('seals the master key to the passkey, proves it and opens the vault with it later', async () => {
		const v = await open();
		const output = prf();
		const staged = await stage(output);
		expect(output.every((b) => b === 0)).toBe(true);
		const head = parseHeadV2(b64decode(staged.head));
		const credential = await passkeyHash(parsePasskeyDescriptor(b64decode(descriptor())));
		const hashes = (list: Uint8Array[]) => list.map(b64encode).sort();
		expect(hashes(head.credentialDescriptorHashes)).toEqual(hashes([...account.input.credentialHashes, credential]));
		expect(hashes(head.slotDescriptorHashes)).toEqual(hashes([...account.input.slotHashes, await sha256(b64decode(staged.wrapper!))]));
		expect(head.authEpoch).toBe(account.input.scope.authEpoch);

		const proved = await verify(staged);
		if (!proved.ok) throw new Error(proved.code);
		await expect(verifyTranscript(PROOF_DOMAIN, b64decode(proved.proof), b64decode(proved.signature), v.privateKey.toPublic())).resolves.toBeUndefined();

		handleLock({ accountId });
		vaults.clear();
		const again = prf();
		expect(await unlock(staged, { prfOutput: again })).toEqual({ ok: true });
		expect(again.every((b) => b === 0)).toBe(true);
		expect(vaults.get(accountId)!.masterKey).toEqual(account.input.amk);
	});

	it('proves nothing when the passkey or the returned bytes differ from what was staged', async () => {
		await open();
		const staged = await stage();
		const wrong: [string, StagedPasskey, Parameters<typeof verify>[1]][] = [
			['another PRF output', staged, { prfOutput: prf(8) }],
			['another wrapper', { ...staged, wrapper: flipped(staged.wrapper!) }, {}],
			['no wrapper', { ...staged, wrapper: undefined }, {}],
			['another head', { ...staged, head: flipped(staged.head) }, {}],
			['another head mac', { ...staged, headMac: flipped(staged.headMac) }, {}],
			['another master key id', { ...staged, masterKeyId: flipped(staged.masterKeyId) }, {}],
			['another relying party', staged, { descriptor: descriptor({ rpId: 'evil.test' }) }],
			['another credential', staged, { descriptor: descriptor({ webauthnCredentialId: new Uint8Array(20).fill(9) }) }]
		];
		for (const [name, returned, change] of wrong) expect(await verify(returned, change), name).toMatchObject({ ok: false });
		expect(await verify(staged)).toMatchObject({ ok: true });
	});

	it('proves nothing that it did not stage itself', async () => {
		await open();
		const staged = await stage();
		handleLock({ accountId });
		await open();
		expect(await verify(staged)).toEqual({ ok: false, code: 'no_pending_operation' });
	});

	it('leaves the vault locked when the passkey does not open it', async () => {
		await open();
		const staged = await stage();
		handleLock({ accountId });
		vaults.clear();
		const wrong: [string, Partial<PasskeyUnlockArgs>][] = [
			['another PRF output', { prfOutput: prf(8) }],
			['another relying party', { rpId: 'evil.test' }],
			['another PRF input', { prfInput: b64encode(new Uint8Array(32).fill(9)) }],
			['another credential', { webauthnCredentialId: b64encode(new Uint8Array(20).fill(9)) }],
			['a changed wrapper', { wrapper: flipped(staged.wrapper!) }],
			['another master key id', { masterKeyId: flipped(staged.masterKeyId) }],
			['a descriptor for another slot', { descriptor: descriptor({ slotId: migration.operationId }) }],
			['another account', { descriptor: descriptor({ accountId: migration.operationId }) }]
		];
		for (const [name, change] of wrong) expect(await unlock(staged, change), name).toEqual({ ok: false, code: 'unwrap_failed' });
		expect(vaults.size).toBe(0);
		expect(saved).toHaveLength(0);
	});

	it('removes the passkey and its slot from the head and keeps the others', async () => {
		await open();
		const credential = new Uint8Array(32).fill(21);
		const slot = new Uint8Array(32).fill(22);
		published = { credentialHashes: [...account.input.credentialHashes, credential], slotHashes: [...account.input.slotHashes, slot] };
		const removal = { ...migration, kind: 'passkey_remove' as const };
		const removed = { passkeyId: slotId, credentialHash: b64encode(credential), wrapperHash: b64encode(slot) };
		const res = await ops.handlePasskeyRemove({ accountId, migration: removal, removed, successor: state() }, heads);
		if (!res.ok) throw new Error(res.code);
		expect(res.staged.wrapper).toBeUndefined();
		const head = parseHeadV2(b64decode(res.staged.head));
		expect(head.credentialDescriptorHashes.map(b64encode)).toEqual(account.input.credentialHashes.map(b64encode));
		expect(head.slotDescriptorHashes.map(b64encode)).toEqual(account.input.slotHashes.map(b64encode));
	});

	it('needs an open vault', async () => {
		const output = prf();
		expect(await ops.handlePasskeyStage({ accountId, migration: { ...migration, slotId, rpId: RP }, passkey, prfOutput: output, successor: state() }, heads)).toEqual({ ok: false, code: 'locked' });
		expect(output.every((b) => b === 0)).toBe(true);
	});
});
