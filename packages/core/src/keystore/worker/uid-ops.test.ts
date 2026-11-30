// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it, vi } from 'vitest';
import { keyMaterial, privateMatchesMaterial } from '$core/keys/keyMaterial';
import { lockKey, V6_KEY_CONFIG } from '$core/keys/pgpKeys';
import { b64encode, bytesEqual, keyId, sha256 } from '$core/keystore/productkeys/encoding';
import { fingerprintBytes } from '$core/keystore/productkeys/pgp';
import type { VaultState } from './state';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({
	Api: class {
		static init() {}
	}
}));
vi.mock('@protontech/crypto/srp', () => ({}));
vi.mock('../idb', () => ({ putVault: async () => {} }));

const { handleReformatKeyWithUids } = await import('./uid-ops');
const { vaults } = await import('./state');

const accountId = '5b6f1c34-7d0e-4c3a-9f61-2a1d3b6c8e90';
const pass = 'key-password';

async function introduced(key: openpgp.PrivateKey, material: Uint8Array, hash?: Uint8Array): Promise<Uint8Array> {
	const event = {
		eventType: 'introduced',
		keyId: keyId(accountId, fingerprintBytes(key)),
		keyEpoch: 1,
		profileId: 'mail-classic-v1',
		publicKeyHash: b64encode(hash ?? (await sha256(material))),
		eventPayload: { publicKeyBytes: b64encode(material), proofOfPossession: '' }
	};
	return new TextEncoder().encode(JSON.stringify(event));
}

async function vaultWith(version: 4 | 6, emails: string[]) {
	const config = version === 6 ? V6_KEY_CONFIG : undefined;
	const { privateKey } = await openpgp.generateKey({
		type: 'curve25519',
		userIDs: emails.map((email) => ({ email })),
		date: new Date(Date.now() - 3600_000),
		format: 'object',
		config
	});
	const v: VaultState = {
		accountId,
		email: emails[0],
		authScheme: 'opaque_v1',
		armoredEncryptedPrivateKey: (await lockKey(privateKey, pass)).armor(),
		privateKey,
		keyPassword: pass,
		accountKeys: new Map(),
		keyVersion: 1,
		aliasKeys: new Map(),
		aliasCurrent: new Map()
	};
	vaults.set(accountId, v);
	return { v, material: await keyMaterial(privateKey.toPublic().write()), config };
}

describe('rebuilding the key for its user ids', () => {
	for (const version of [4, 6] as const) {
		it(`v${version} adds an address without touching the key material`, async () => {
			const { v, material } = await vaultWith(version, ['ada@thelemail.test']);
			const res = await handleReformatKeyWithUids({ accountId, emails: ['ada@thelemail.test', 'alias@thelemail.test'], historyEvents: [await introduced(v.privateKey, material)] });
			if (!res.ok || res.unchanged) throw new Error(`unexpected ${JSON.stringify(res)}`);
			expect(bytesEqual(await keyMaterial(res.publicKeyArmored), material)).toBe(true);
			expect(await privateMatchesMaterial(material, res.encryptedPrivateKey)).toBe(true);
			const pub = await openpgp.readKey({ armoredKey: res.publicKeyArmored });
			expect(pub.users.map((u) => u.userID?.email)).toEqual(['ada@thelemail.test', 'alias@thelemail.test']);
		});
	}

	it('leaves a key that already matches its history alone', async () => {
		const { v, material } = await vaultWith(6, ['ada@thelemail.test']);
		const res = await handleReformatKeyWithUids({ accountId, emails: ['ada@thelemail.test'], historyEvents: [await introduced(v.privateKey, material)] });
		expect(res).toEqual({ ok: true, unchanged: true });
	});

	it('repairs a key whose signatures drifted from its history', async () => {
		const { v, material, config } = await vaultWith(6, ['ada@thelemail.test']);
		const { privateKey: drifted } = await openpgp.reformatKey({ privateKey: v.privateKey, userIDs: [{ email: 'ada@thelemail.test' }], format: 'object', config });
		v.privateKey = drifted;
		v.armoredEncryptedPrivateKey = (await lockKey(drifted, pass)).armor();
		expect(await privateMatchesMaterial(material, v.armoredEncryptedPrivateKey)).toBe(false);

		const res = await handleReformatKeyWithUids({ accountId, emails: ['ada@thelemail.test'], historyEvents: [await introduced(drifted, material)] });
		if (!res.ok || res.unchanged) throw new Error(`unexpected ${JSON.stringify(res)}`);
		expect(bytesEqual(await keyMaterial(res.publicKeyArmored), material)).toBe(true);
		expect(await privateMatchesMaterial(material, res.encryptedPrivateKey)).toBe(true);
	});

	it('refuses to rebuild without the key in history', async () => {
		const { v, material } = await vaultWith(6, ['ada@thelemail.test']);
		const other = (await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: 'x@thelemail.test' }], format: 'object' })).privateKey;
		expect(await handleReformatKeyWithUids({ accountId, emails: ['ada@thelemail.test'], historyEvents: [await introduced(other, material)] })).toEqual({ ok: false, code: 'no_history' });
		expect(await handleReformatKeyWithUids({ accountId, emails: ['ada@thelemail.test'], historyEvents: [await introduced(v.privateKey, material, new Uint8Array(32))] })).toEqual({
			ok: false,
			code: 'no_history'
		});
	});
});
