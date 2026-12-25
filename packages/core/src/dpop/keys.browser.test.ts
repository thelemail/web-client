import { describe, expect, it } from 'vitest';
import { forgetAllDpopKeys, forgetDpopKey, handleDpopAdopt, handleDpopProof } from './keys';
import { jwkThumbprint, type DpopJwk } from './proof';

function decode(segment: string): Record<string, unknown> {
	const std = segment.replaceAll('-', '+').replaceAll('_', '/');
	const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
	return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

async function thumbprintOf(proof: string): Promise<string> {
	return jwkThumbprint(decode(proof.split('.')[0]).jwk as DpopJwk);
}

function rawRecord(slot: string): Promise<{ privateKey: CryptoKey } | undefined> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open('thelemail-dpop', 1);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const req = db.transaction('keys', 'readonly').objectStore('keys').get(slot);
			req.onsuccess = () => {
				db.close();
				resolve(req.result);
			};
			req.onerror = () => reject(req.error);
		};
	});
}

const request = { htm: 'GET', htu: 'https://api.test.thelemail.local/v1/me' };

describe('dpop key store', () => {
	it('keeps one non-extractable key per slot across racing callers', async () => {
		const slot = `acct-${crypto.randomUUID()}`;
		const proofs = await Promise.all(Array.from({ length: 6 }, () => handleDpopProof({ slot, ...request })));
		const prints = new Set(await Promise.all(proofs.map((p) => thumbprintOf(p.proof))));
		expect(prints.size).toBe(1);
		const stored = await rawRecord(slot);
		expect(stored?.privateKey.extractable).toBe(false);
		await forgetDpopKey({ slot });
	});

	it('signs proofs that verify against the embedded key', async () => {
		const slot = `acct-${crypto.randomUUID()}`;
		const { proof } = await handleDpopProof({ slot, htm: 'post', htu: 'https://api.test.thelemail.local/v1/auth/refresh?x=1', nonce: 'n-1' });
		const [h, p, s] = proof.split('.');
		const header = decode(h) as { jwk: JsonWebKey };
		const key = await crypto.subtle.importKey('jwk', header.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const std = s.replaceAll('-', '+').replaceAll('_', '/');
		const sig = Uint8Array.from(atob(std + '='.repeat((4 - (std.length % 4)) % 4)), (c) => c.charCodeAt(0));
		const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, new TextEncoder().encode(`${h}.${p}`));
		expect(ok).toBe(true);
		expect(decode(p)).toMatchObject({ htm: 'POST', htu: 'https://api.test.thelemail.local/v1/auth/refresh', nonce: 'n-1' });
		await forgetDpopKey({ slot });
	});

	it('applies the clock offset to iat', async () => {
		const slot = `acct-${crypto.randomUUID()}`;
		const { proof } = await handleDpopProof({ slot, ...request, serverClockOffsetMs: 120_000 });
		const iat = decode(proof.split('.')[1]).iat as number;
		expect(iat - Math.floor(Date.now() / 1000)).toBeGreaterThanOrEqual(119);
		await forgetDpopKey({ slot });
	});

	it('moves a pending key onto the account and replaces the old one', async () => {
		const pending = `pending:${crypto.randomUUID()}`;
		const account = `acct-${crypto.randomUUID()}`;
		const old = await thumbprintOf((await handleDpopProof({ slot: account, ...request })).proof);
		const fresh = await thumbprintOf((await handleDpopProof({ slot: pending, ...request })).proof);
		expect(fresh).not.toBe(old);
		await handleDpopAdopt({ from: pending, to: account });
		expect(await thumbprintOf((await handleDpopProof({ slot: account, ...request })).proof)).toBe(fresh);
		expect(await rawRecord(pending)).toBeUndefined();
		await forgetDpopKey({ slot: account });
	});

	it('creates a new key after the slot is forgotten', async () => {
		const slot = `acct-${crypto.randomUUID()}`;
		const before = await thumbprintOf((await handleDpopProof({ slot, ...request })).proof);
		await forgetDpopKey({ slot });
		expect(await rawRecord(slot)).toBeUndefined();
		const after = await thumbprintOf((await handleDpopProof({ slot, ...request })).proof);
		expect(after).not.toBe(before);
		await forgetAllDpopKeys();
		expect(await rawRecord(slot)).toBeUndefined();
	});
});
