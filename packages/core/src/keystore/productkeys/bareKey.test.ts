// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import { arrayBufferBytes } from '../../keys/bytes';
import { utf8 } from './canonical';
import { stripUserIds } from './convert';
import { signTranscript, verifyTranscript } from './pgp';

const DOMAIN = 'thelemail/test/v1';
const raw = utf8('{}');

async function v4Key() {
	const { privateKey } = await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: 'nora@thelemail.test' }], format: 'object', config: { v6Keys: false } });
	const bare = await openpgp.readKey({ binaryKey: arrayBufferBytes(stripUserIds(privateKey)) });
	return { privateKey, bare };
}

describe('a v4 key taken from the key history', () => {
	it('checks the signatures its primary key made', async () => {
		const { privateKey, bare } = await v4Key();
		expect(privateKey.keyPacket.version).toBe(4);
		expect(bare.users).toHaveLength(0);
		const signature = await signTranscript(DOMAIN, raw, privateKey);
		await verifyTranscript(DOMAIN, raw, signature, bare);
		await expect(verifyTranscript(DOMAIN, utf8('{"a":1}'), signature, bare)).rejects.toMatchObject({ code: 'signature' });
		await expect(verifyTranscript(DOMAIN, raw, signature, (await v4Key()).bare)).rejects.toMatchObject({ code: 'signature' });
	});
});
