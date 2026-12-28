// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { generateMailKey } from '../../keys/pgpKeys';
import { denyNewWrites, liftRestrictions, restrictProfiles, type Restriction } from '../restrictions';
import { MAIL_CLASSIC, open, seal } from './profileAdapter';

const allowed: Restriction = { create: true, decrypt: true, verify: true, newWriteCutoff: '', activeReadCutoff: '' };
const newKey = () => generateMailKey(MAIL_CLASSIC, { userIDs: [{ email: 'mara@calloway.test' }], date: new Date(Date.now() - 1000) });
const stopped = { name: 'ProfileStoppedError' };

afterEach(liftRestrictions);

describe('a stopped mail profile', () => {
	it('is not written, and old mail still opens', async () => {
		const { publicKey, privateKey } = await newKey();
		const sealed = await seal({ scope: 'storage', text: 'hello', recipients: [publicKey] });
		restrictProfiles({ [MAIL_CLASSIC]: { ...allowed, create: false } }, () => 0);
		await expect(seal({ scope: 'storage', text: 'hello', recipients: [publicKey] })).rejects.toMatchObject(stopped);
		await expect(newKey()).rejects.toMatchObject(stopped);
		expect((await open({ scope: 'storage', message: sealed, decryptionKeys: privateKey })).data).toBe('hello');
	});

	it('stops at its cutoff day', async () => {
		const { publicKey } = await newKey();
		let now = Date.parse('2027-03-01T00:00:00Z') / 1000 - 1;
		restrictProfiles({ [MAIL_CLASSIC]: { ...allowed, newWriteCutoff: '2027-03-01' } }, () => now);
		await seal({ scope: 'storage', text: 'hello', recipients: [publicKey] });
		now += 1;
		await expect(seal({ scope: 'storage', text: 'hello', recipients: [publicKey] })).rejects.toMatchObject(stopped);
	});

	it('does not open mail once reading is withdrawn', async () => {
		const { publicKey, privateKey } = await newKey();
		const sealed = await seal({ scope: 'storage', text: 'hello', recipients: [publicKey] });
		restrictProfiles({ [MAIL_CLASSIC]: { ...allowed, decrypt: false } }, () => 0);
		await expect(open({ scope: 'storage', message: sealed, decryptionKeys: privateKey })).rejects.toMatchObject({ reason: 'profile_violation' });
		denyNewWrites();
		expect((await open({ scope: 'storage', message: sealed, decryptionKeys: privateKey })).data).toBe('hello');
	});
});
