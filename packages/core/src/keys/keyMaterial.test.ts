// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as openpgp from 'openpgp';
import vectors from '../interop/vectors/key-material.json';
import { b64decode, b64encode, bytesEqual } from '$core/keystore/productkeys/encoding';
import { bytesToHex } from './encode';
import { KeyMaterialError, encodePackets, keyMaterial, keyMaterialDigest, privateMatchesMaterial, spliceIdentities, splitPackets, subkeyCount } from './keyMaterial';
import { reformatWithUserIDs, V6_KEY_CONFIG } from './pgpKeys';

describe('key material vectors', () => {
	for (const c of vectors.cases) {
		it(c.name, async () => {
			const key = b64decode(c.key);
			if (c.error) {
				await expect(keyMaterial(key)).rejects.toMatchObject({ code: 'malformed' });
				return;
			}
			expect(b64encode(await keyMaterial(key))).toBe(c.material);
			expect(bytesToHex(await keyMaterialDigest(key))).toBe(c.digest);
		});
	}
});

async function generated(version: 4 | 6) {
	const { privateKey, publicKey } = await openpgp.generateKey({
		type: 'curve25519',
		userIDs: [{ email: 'nora@thelemail.test' }],
		date: new Date(Date.now() - 3600_000),
		format: 'object',
		config: version === 6 ? V6_KEY_CONFIG : undefined
	});
	const locked = await openpgp.encryptKey({ privateKey, passphrase: 'pass', config: version === 6 ? V6_KEY_CONFIG : undefined });
	return { privateKey, publicKey, locked: locked.armor() };
}

describe('splicing user ids onto history material', () => {
	for (const version of [4, 6] as const) {
		it(`v${version} keeps the material and every secret packet`, async () => {
			const k = await generated(version);
			const material = await keyMaterial(k.publicKey.write());
			const { privateKey: certified } = await reformatWithUserIDs(k.privateKey, [{ email: 'nora@thelemail.test' }, { email: 'alias@thelemail.test' }]);
			const out = await spliceIdentities(material, certified.toPublic().write(), k.locked);

			expect(bytesEqual(await keyMaterial(out.publicKey), material)).toBe(true);
			expect(await privateMatchesMaterial(material, out.privateKey)).toBe(true);
			const pub = await openpgp.readKey({ binaryKey: out.publicKey });
			expect(pub.users.map((u) => u.userID?.email)).toEqual(['nora@thelemail.test', 'alias@thelemail.test']);
			const priv = await openpgp.readPrivateKey({ binaryKey: out.privateKey });
			const unlocked = await openpgp.decryptKey({ privateKey: priv, passphrase: 'pass' });
			expect(unlocked.getFingerprint()).toBe(k.privateKey.getFingerprint());
			await expect(unlocked.getEncryptionKey()).resolves.toBeTruthy();
			expect(subkeyCount(material)).toBe(1);
		});
	}

	it('refuses a private key without the secret subkey', async () => {
		const k = await generated(6);
		const material = await keyMaterial(k.publicKey.write());
		const stored = splitPackets((await openpgp.readPrivateKey({ armoredKey: k.locked })).write()).map((p) =>
			p.tag === 7 ? splitPackets(k.publicKey.write()).find((q) => q.tag === 14)! : p
		);
		const { privateKey: certified } = await reformatWithUserIDs(k.privateKey, [{ email: 'nora@thelemail.test' }]);
		await expect(spliceIdentities(material, certified.toPublic().write(), encodePackets(stored))).rejects.toMatchObject({ code: 'secret_missing' });
	});

	it('reformatKey alone changes the material', async () => {
		const k = await generated(6);
		const material = await keyMaterial(k.publicKey.write());
		const { privateKey: reformatted } = await reformatWithUserIDs(k.privateKey, [{ email: 'nora@thelemail.test' }]);
		expect(bytesEqual(await keyMaterial(reformatted.toPublic().write()), material)).toBe(false);
		expect(await privateMatchesMaterial(material, reformatted.write())).toBe(false);
	});

	it('rejects material that is not canonical', async () => {
		const k = await generated(6);
		const material = await keyMaterial(k.publicKey.write());
		const first = splitPackets(material)[0];
		const old = new Uint8Array([0x80 | (first.tag << 2), first.body.length, ...first.body]);
		await expect(spliceIdentities(old, k.publicKey.write(), k.locked)).rejects.toBeInstanceOf(KeyMaterialError);
	});
});
