// @vitest-environment node
import { describe, expect, it } from 'vitest';
import vectors from '../interop/vectors/dpop.json';
import {
	accessTokenHash,
	createProof,
	jwkFromPoint,
	jwkThumbprint,
	normalizeHtu,
	publicJwk,
	signingInput,
	type DpopClaims,
	type DpopJwk
} from './proof';

function fromB64(s: string): Uint8Array {
	return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function fromB64url(s: string): Uint8Array {
	const std = s.replaceAll('-', '+').replaceAll('_', '/');
	return fromB64(std + '='.repeat((4 - (std.length % 4)) % 4));
}

function decodeSegment(s: string): unknown {
	return JSON.parse(new TextDecoder().decode(fromB64url(s)));
}

describe('DPoP proofs agree with trust', () => {
	it('derives the same JWK from the public point', () => {
		expect(jwkFromPoint(fromB64(vectors.publicKey))).toEqual(vectors.jwk);
	});

	it('computes the same key thumbprint', async () => {
		expect(await jwkThumbprint(vectors.jwk as DpopJwk)).toBe(vectors.jkt);
	});

	it('computes the same access token hash', async () => {
		expect(await accessTokenHash(vectors.accessToken)).toBe(vectors.ath);
	});

	it('rebuilds the signing input byte for byte', () => {
		expect(signingInput(vectors.jwk as DpopJwk, vectors.claims as DpopClaims)).toBe(vectors.signingInput);
	});

	it('matches the proof prefix', () => {
		expect(vectors.proof.startsWith(`${vectors.signingInput}.`)).toBe(true);
	});

	it('normalises target URIs the same way', () => {
		for (const [raw, want] of Object.entries(vectors.normalize)) {
			expect(normalizeHtu(raw), raw).toBe(want);
		}
	});

	it('verifies the vector signature with WebCrypto', async () => {
		const key = await crypto.subtle.importKey('jwk', { ...vectors.jwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const [h, p, s] = vectors.proof.split('.');
		const ok = await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			key,
			fromB64url(s) as BufferSource,
			new TextEncoder().encode(`${h}.${p}`)
		);
		expect(ok).toBe(true);
	});
});

describe('createProof', () => {
	it('produces a proof that verifies against its embedded key', async () => {
		const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
		const proof = await createProof(keys, {
			htm: 'post',
			htu: 'HTTPS://API.thelemail.test:443/v1/./auth/refresh?x=1#y',
			iat: 1790856000,
			accessToken: vectors.accessToken,
			nonce: 'server-nonce'
		});
		const [h, p, s] = proof.split('.');
		const header = decodeSegment(h) as { typ: string; alg: string; jwk: DpopJwk };
		expect(Object.keys(header)).toEqual(['typ', 'alg', 'jwk']);
		expect(Object.keys(header.jwk)).toEqual(['kty', 'crv', 'x', 'y']);
		expect(header.typ).toBe('dpop+jwt');
		expect(header.alg).toBe('ES256');
		expect(header.jwk).toEqual(await publicJwk(keys.publicKey));
		const claims = decodeSegment(p) as DpopClaims;
		expect(Object.keys(claims)).toEqual(['jti', 'htm', 'htu', 'iat', 'ath', 'nonce']);
		expect(claims.htm).toBe('POST');
		expect(claims.htu).toBe('https://api.thelemail.test/v1/auth/refresh');
		expect(claims.ath).toBe(vectors.ath);
		expect(fromB64url(claims.jti)).toHaveLength(16);
		const signature = fromB64url(s);
		expect(signature).toHaveLength(64);
		const embedded = await crypto.subtle.importKey('jwk', { ...header.jwk, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const ok = await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			embedded,
			signature as BufferSource,
			new TextEncoder().encode(`${h}.${p}`)
		);
		expect(ok).toBe(true);
	});

	it('omits ath and nonce when there is neither', async () => {
		const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
		const proof = await createProof(keys, { htm: 'GET', htu: 'https://api.thelemail.test/v1/me', iat: 1 });
		expect(Object.keys(decodeSegment(proof.split('.')[1]) as object)).toEqual(['jti', 'htm', 'htu', 'iat']);
	});

	it('never reuses a jti', async () => {
		const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
		const req = { htm: 'GET', htu: 'https://api.thelemail.test/v1/me', iat: 1 };
		const a = decodeSegment((await createProof(keys, req)).split('.')[1]) as DpopClaims;
		const b = decodeSegment((await createProof(keys, req)).split('.')[1]) as DpopClaims;
		expect(a.jti).not.toBe(b.jti);
	});
});
