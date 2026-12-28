// @vitest-environment node
import * as openpgp from 'openpgp';
import { beforeAll, expect, it, vi } from 'vitest';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({ Api: class {} }));
vi.mock('$core/policy/live', () => ({
	requireSending: async () => {
		throw new Error('crypto_sending_paused');
	}
}));

import { generateMailKey } from '$core/keys/pgpKeys';
import { handleEncrypt } from './content-ops';
import { vaults, type VaultState } from './state';

let own: openpgp.PrivateKey;
let stranger: openpgp.PrivateKey;

const newKey = async (email: string) =>
	(await generateMailKey('mail-classic-v1', { userIDs: [{ email }], date: new Date() })).privateKey;

const encryptFor = (to: openpgp.PrivateKey) =>
	handleEncrypt({ accountId: 'acc', recipientPublicKeyArmored: to.toPublic().armor(), plaintext: new Uint8Array([1, 2, 3]) });

beforeAll(async () => {
	own = await newKey('ivo.calloway@thelemail.test');
	stranger = await newKey('mara.calloway@thelemail.test');
	vaults.set('acc', { accountId: 'acc', privateKey: own, accountKeys: new Map(), aliasKeys: new Map() } as unknown as VaultState);
});

it('keeps saving to the own key while sends are paused', async () => {
	expect(await encryptFor(own)).toMatchObject({ ok: true });
});

it('refuses another key while sends are paused', async () => {
	await expect(encryptFor(stranger)).rejects.toThrow('crypto_sending_paused');
});
