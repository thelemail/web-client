export interface DpopJwk {
	kty: 'EC';
	crv: 'P-256';
	x: string;
	y: string;
}

export interface DpopClaims {
	jti: string;
	htm: string;
	htu: string;
	iat: number;
	ath?: string;
	nonce?: string;
}

export interface DpopRequest {
	htm: string;
	htu: string;
	iat: number;
	accessToken?: string;
	ath?: string;
	nonce?: string;
}

const COORD = 32;
const encoder = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
	let s = '';
	for (const b of bytes) s += String.fromCharCode(b);
	return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function sha256b64url(text: string): Promise<string> {
	return b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}

export function jwkFromPoint(point: Uint8Array): DpopJwk {
	if (point.length !== 1 + 2 * COORD || point[0] !== 4) throw new Error('dpop: not an uncompressed P-256 point');
	return {
		kty: 'EC',
		crv: 'P-256',
		x: b64url(point.subarray(1, 1 + COORD)),
		y: b64url(point.subarray(1 + COORD))
	};
}

export async function publicJwk(key: CryptoKey): Promise<DpopJwk> {
	return jwkFromPoint(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
}

export function jwkThumbprint(jwk: DpopJwk): Promise<string> {
	return sha256b64url(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }));
}

export function accessTokenHash(token: string): Promise<string> {
	return sha256b64url(token);
}

function isUnreserved(c: number): boolean {
	return (
		(c >= 0x61 && c <= 0x7a) ||
		(c >= 0x41 && c <= 0x5a) ||
		(c >= 0x30 && c <= 0x39) ||
		c === 0x2d ||
		c === 0x2e ||
		c === 0x5f ||
		c === 0x7e
	);
}

function normalizePercent(path: string): string {
	return path.replace(/%(..)?/g, (match, hex: string | undefined) => {
		if (!hex || !/^[0-9A-Fa-f]{2}$/.test(hex)) throw new Error('dpop: invalid target URI');
		const value = parseInt(hex, 16);
		return isUnreserved(value) ? String.fromCharCode(value) : `%${hex.toUpperCase()}`;
	});
}

function removeDotSegments(input: string): string {
	const out: string[] = [];
	let rest = input;
	while (rest !== '') {
		if (rest.startsWith('../')) rest = rest.slice(3);
		else if (rest.startsWith('./')) rest = rest.slice(2);
		else if (rest.startsWith('/./')) rest = rest.slice(2);
		else if (rest === '/.') rest = '/';
		else if (rest.startsWith('/../')) {
			rest = rest.slice(3);
			out.pop();
		} else if (rest === '/..') {
			rest = '/';
			out.pop();
		} else if (rest === '.' || rest === '..') rest = '';
		else {
			const start = rest.startsWith('/') ? 1 : 0;
			const slash = rest.indexOf('/', start);
			const end = slash < 0 ? rest.length : slash;
			out.push(rest.slice(0, end));
			rest = rest.slice(end);
		}
	}
	return out.join('');
}

export function normalizeHtu(raw: string): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error('dpop: invalid target URI');
	}
	const scheme = url.protocol.slice(0, -1).toLowerCase();
	if ((scheme !== 'https' && scheme !== 'http') || url.hostname === '' || url.username !== '' || url.password !== '') {
		throw new Error('dpop: invalid target URI');
	}
	const host = url.host.toLowerCase();
	const path = removeDotSegments(normalizePercent(url.pathname)) || '/';
	return `${scheme}://${host}${path}`;
}

export function claimsJson(claims: DpopClaims): string {
	const ordered: Record<string, string | number> = {
		jti: claims.jti,
		htm: claims.htm,
		htu: claims.htu,
		iat: claims.iat
	};
	if (claims.ath) ordered.ath = claims.ath;
	if (claims.nonce) ordered.nonce = claims.nonce;
	return JSON.stringify(ordered);
}

export function signingInput(jwk: DpopJwk, claims: DpopClaims): string {
	const header = JSON.stringify({
		typ: 'dpop+jwt',
		alg: 'ES256',
		jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }
	});
	return `${b64url(encoder.encode(header))}.${b64url(encoder.encode(claimsJson(claims)))}`;
}

export async function buildClaims(req: DpopRequest): Promise<DpopClaims> {
	const ath = req.ath ?? (req.accessToken ? await accessTokenHash(req.accessToken) : undefined);
	return {
		jti: b64url(crypto.getRandomValues(new Uint8Array(16))),
		htm: req.htm.toUpperCase(),
		htu: normalizeHtu(req.htu),
		iat: req.iat,
		...(ath ? { ath } : {}),
		...(req.nonce ? { nonce: req.nonce } : {})
	};
}

export async function createProof(keys: CryptoKeyPair, req: DpopRequest): Promise<string> {
	const input = signingInput(await publicJwk(keys.publicKey), await buildClaims(req));
	const signature = await crypto.subtle.sign(
		{ name: 'ECDSA', hash: 'SHA-256' },
		keys.privateKey,
		encoder.encode(input)
	);
	return `${input}.${b64url(new Uint8Array(signature))}`;
}
