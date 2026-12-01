// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as openpgp from 'openpgp';
import corpus from '../../interop/vectors/openpgp-profile.json';
import { MAIL_CLASSIC, PgpProfileError, open, seal, suiteFor, type Entry, type Scope, type Verification } from './profileAdapter';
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
			entry: entry === 'strict' ? ('strict' as Entry) : 'read',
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

describe('openpgp profile corpus agrees with trust', () => {
	it('carries both corpora', () => {
		expect(corpus.schema).toBe('thelemail-vectors/openpgp-profile/v1');
		expect(corpus.profile).toBe(MAIL_CLASSIC);
		expect(new Set(corpus.cases.map((c) => c.corpus))).toEqual(new Set(['T01', 'T02']));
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

describe('seal writes the profile whatever the recipient advertises', () => {
	const suite = suiteFor(MAIL_CLASSIC);

	it('forces PKESKv6 and SEIPDv2 AES-256/OCB/64 KiB for a v4 owner without the feature', async () => {
		const owner = await publicKeys.get('owner-v4')!;
		const signer = await privateKeys.get('signer')!;
		const msg = await seal({ scope: 'storage', plaintext: new TextEncoder().encode('hello'), recipients: [owner], signingKeys: [signer] });
		const outer = scanOuter(msg, { strict: suite, scope: 'storage', maxPkesk: 1, allowNoise: false });
		expect(outer.pkesks.map((k) => k.version)).toEqual([6]);
		expect(outer.seipd).toEqual({ version: 2, cipher: openpgp.enums.symmetric.aes256, aead: openpgp.enums.aead.ocb, chunkSizeByte: 10 });
		const out = await open({ entry: 'strict', scope: 'storage', message: msg, decryptionKeys: await privateKeys.get('owner-v4')!, verificationKeys: [await publicKeys.get('signer')!], format: 'utf8' });
		expect(out.data).toBe('hello');
		expect(out.profile).toBe(MAIL_CLASSIC);
		expect(await verified(out.signatures)).toBe(true);
	});

	it('refuses two owners for a storage object', async () => {
		const recipients = [await publicKeys.get('owner')!, await publicKeys.get('member')!];
		await expect(seal({ scope: 'storage', plaintext: new Uint8Array([1]), recipients })).rejects.toMatchObject({ reason: 'too_many_recipients' });
		const shared = await seal({ scope: 'shared', plaintext: new Uint8Array([1]), recipients });
		await expect(open({ scope: 'storage', message: shared, decryptionKeys: await privateKeys.get('owner')! })).rejects.toMatchObject({ reason: 'too_many_recipients' });
	});

	it('sends a v4 external recipient to the external profile instead of SEIPDv1', async () => {
		await expect(seal({ scope: 'external', plaintext: new Uint8Array([1]), recipients: [await publicKeys.get('owner-v4')!] })).rejects.toMatchObject({ reason: 'external_profile_required' });
	});

	it('produces messages trust reads under the strict profile', async () => {
		const msg = await seal({ scope: 'storage', plaintext: new Uint8Array([7, 8, 9]), recipients: [await publicKeys.get('owner')!], format: 'armored' });
		const out = await open({ entry: 'strict', scope: 'storage', message: msg, decryptionKeys: await privateKeys.get('owner')!, format: 'binary' });
		expect(out.data).toEqual(new Uint8Array([7, 8, 9]));
	});
});
