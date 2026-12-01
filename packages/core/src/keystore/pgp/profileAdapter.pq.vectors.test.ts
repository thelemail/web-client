// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as openpgp from 'openpgp';
import corpus from '../../interop/vectors/openpgp-pq.json';
import rfc from '../../interop/vectors/rfc9980.json';
import { keyLabel } from '../../directory/keyLabel';
import { ALGO_MLKEM768_X25519 } from '../../keys/mailShapes';
import { MAIL_CLASSIC, MAIL_PQ, PgpProfileError, REASON_RECIPIENT_NOT_PQ, open, profileForRecipients, seal, suiteFor, type Scope, type Verification } from './profileAdapter';
import { scanOuter } from './packets';

function bytes(b64: string): Uint8Array {
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

type Expect = { result: string; profile?: string; verified?: boolean };

const privateKeys = new Map<string, Promise<openpgp.PrivateKey>>();
const publicKeys = new Map<string, Promise<openpgp.PublicKey>>();
for (const k of corpus.keys) {
	privateKeys.set(k.name, openpgp.readPrivateKey({ armoredKey: k.privateKeyArmored }));
	publicKeys.set(k.name, openpgp.readKey({ armoredKey: k.publicKeyArmored }) as Promise<openpgp.PublicKey>);
}

async function verified(signatures: Verification[]): Promise<boolean> {
	for (const s of signatures) {
		try {
			await s.verified;
			return true;
		} catch {
			continue;
		}
	}
	return false;
}

async function run(entry: string, c: (typeof corpus.cases)[number]): Promise<{ got: Expect; data?: Uint8Array }> {
	const scope: Scope = entry === 'external' ? 'external' : (c.scope as Scope);
	const verificationKeys = await Promise.all(c.senders.map((s) => publicKeys.get(s)!));
	try {
		const out = await open({
			entry: entry === 'strict' ? 'strict' : 'read',
			profileId: MAIL_PQ,
			scope,
			message: bytes(c.message),
			decryptionKeys: await privateKeys.get(c.key)!,
			verificationKeys,
			format: 'binary'
		});
		const got: Expect = { result: 'accept', profile: out.profile };
		if (await verified(out.signatures)) got.verified = true;
		return { got, data: out.data as Uint8Array };
	} catch (err) {
		if (err instanceof PgpProfileError) return { got: { result: err.reason } };
		throw err;
	}
}

describe('post-quantum corpus agrees with trust', () => {
	it('carries messages from both implementations', () => {
		expect(corpus.schema).toBe('thelemail-vectors/openpgp-pq/v1');
		expect(corpus.profile).toBe(MAIL_PQ);
		expect(new Set(corpus.cases.map((c) => c.corpus))).toEqual(new Set(['T01', 'T02']));
		expect(corpus.cases.some((c) => c.id.startsWith('go-'))).toBe(true);
		expect(corpus.cases.some((c) => c.id.startsWith('js-'))).toBe(true);
	});

	for (const c of corpus.cases) {
		for (const [entry, want] of Object.entries(c.expect as Record<string, Expect>)) {
			it(`${c.id} ${entry} → ${want.result}`, async () => {
				const { got, data } = await run(entry, c);
				expect(got).toEqual(want);
				if (got.result === 'accept' && c.plaintext) {
					expect(data).toEqual(bytes(c.plaintext));
				}
			});
		}
	}
});

describe('seal under mail-pq-v1', () => {
	const suite = suiteFor(MAIL_PQ);

	it('writes only ML-KEM-768+X25519 session keys that trust reads strictly', async () => {
		const owner = await publicKeys.get('go-pq-owner')!;
		const signer = await privateKeys.get('js-pq-signer')!;
		const msg = await seal({ profileId: MAIL_PQ, scope: 'storage', plaintext: new TextEncoder().encode('hello'), recipients: [owner], signingKeys: [signer] });
		const outer = scanOuter(msg, { strict: suite, scope: 'storage', maxPkesk: 1, allowNoise: false });
		expect(outer.pkesks.map((k) => [k.version, k.algorithm])).toEqual([[6, ALGO_MLKEM768_X25519]]);
		expect(outer.seipd).toEqual({ version: 2, cipher: openpgp.enums.symmetric.aes256, aead: openpgp.enums.aead.ocb, chunkSizeByte: 10 });
		const out = await open({ entry: 'strict', profileId: MAIL_PQ, scope: 'storage', message: msg, decryptionKeys: await privateKeys.get('go-pq-owner')!, verificationKeys: [await publicKeys.get('js-pq-signer')!], format: 'utf8' });
		expect(out.data).toBe('hello');
		expect(out.profile).toBe(MAIL_PQ);
		expect(await verified(out.signatures)).toBe(true);
	});

	it('picks the profile from the recipients and explains a classic member', async () => {
		const pq = [await publicKeys.get('go-pq-owner')!, await publicKeys.get('js-pq-owner')!];
		const classic = await publicKeys.get('go-classic-member')!;
		expect(await profileForRecipients(pq)).toEqual({ profile: MAIL_PQ });
		expect(await profileForRecipients([classic])).toEqual({ profile: MAIL_CLASSIC });
		expect(await profileForRecipients([...pq, classic])).toEqual({ profile: MAIL_CLASSIC, reason: REASON_RECIPIENT_NOT_PQ });
		const mixed = await seal({ scope: 'shared', plaintext: new Uint8Array([1]), recipients: [...pq, classic] });
		const out = await open({ scope: 'shared', message: mixed, decryptionKeys: await privateKeys.get('go-pq-owner')!, format: 'binary' });
		expect(out.profile).toBe(MAIL_CLASSIC);
		await expect(open({ entry: 'strict', profileId: MAIL_PQ, scope: 'shared', message: mixed, decryptionKeys: await privateKeys.get('go-pq-owner')! })).rejects.toMatchObject({ reason: 'profile_violation' });
	});

	it('refuses a classical recipient instead of adding a classical wrapper', async () => {
		const recipients = [await publicKeys.get('go-pq-owner')!, await publicKeys.get('go-classic-member')!];
		await expect(seal({ profileId: MAIL_PQ, scope: 'shared', plaintext: new Uint8Array([1]), recipients })).rejects.toMatchObject({ reason: 'profile_violation', field: 'recipient' });
	});
});

describe('RFC 9980 Appendix A', () => {
	for (const c of rfc.cases) {
		it(c.name, async () => {
			const secret = await openpgp.readPrivateKey({ armoredKey: c.secretKeyArmored });
			const pub = (await openpgp.readKey({ armoredKey: c.publicKeyArmored })) as openpgp.PublicKey;
			expect(pub.getFingerprint()).toBe(c.fingerprint);
			expect(keyLabel(pub)).toBe(c.label);
			const out = await open({ scope: 'external', message: c.message, decryptionKeys: secret, verificationKeys: [pub], format: 'utf8' });
			expect(out.data).toBe(c.plaintext);
			expect(await verified(out.signatures)).toBe(true);
			if (c.signature) {
				const result = await openpgp.verify({
					message: await openpgp.createMessage({ text: c.plaintext }),
					signature: await openpgp.readSignature({ armoredSignature: c.signature }),
					verificationKeys: pub
				});
				await expect(result.signatures[0].verified).resolves.toBe(true);
			}
		});
	}
});

describe('dual signatures', () => {
	it('signs with one classical and one composite key and reads the pair strictly', async () => {
		const owner = await publicKeys.get('go-pq-owner')!;
		const classic = await privateKeys.get('go-classic-member')!;
		const composite = await privateKeys.get('js-pq-signer')!;
		const msg = await seal({ profileId: MAIL_PQ, scope: 'storage', plaintext: new TextEncoder().encode('both'), recipients: [owner], signingKeys: [composite, classic] });
		const out = await open({
			entry: 'strict',
			profileId: MAIL_PQ,
			scope: 'storage',
			message: msg,
			decryptionKeys: await privateKeys.get('go-pq-owner')!,
			verificationKeys: [classic.toPublic(), composite.toPublic()],
			format: 'utf8'
		});
		expect(out.data).toBe('both');
		expect(out.signatures).toHaveLength(2);
		for (const s of out.signatures) await expect(s.verified).resolves.toBe(true);
	});

	it('refuses two classical signers', async () => {
		const owner = await publicKeys.get('go-pq-owner')!;
		const classic = await privateKeys.get('go-classic-member')!;
		await expect(
			seal({ profileId: MAIL_PQ, scope: 'storage', plaintext: new Uint8Array([1]), recipients: [owner], signingKeys: [classic, classic] })
		).rejects.toMatchObject({ reason: 'profile_violation', field: 'signers' });
	});
});
