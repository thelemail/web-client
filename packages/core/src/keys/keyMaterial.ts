import * as openpgp from 'openpgp';
import { concat, sha256 } from '$core/keystore/productkeys/encoding';

export type KeyMaterialFailure = 'malformed' | 'mismatch' | 'secret_missing';

export class KeyMaterialError extends Error {
	code: KeyMaterialFailure;
	constructor(code: KeyMaterialFailure, message: string) {
		super(message);
		this.code = code;
		this.name = 'KeyMaterialError';
	}
}

const TAG = {
	signature: 2,
	secretKey: 5,
	publicKey: 6,
	secretSubkey: 7,
	marker: 10,
	trust: 12,
	userID: 13,
	publicSubkey: 14,
	userAttribute: 17,
	padding: 21
} as const;

export interface RawPacket {
	tag: number;
	body: Uint8Array;
}

const malformed = (why: string): never => {
	throw new KeyMaterialError('malformed', why);
};

function header(raw: Uint8Array, at: number): { tag: number; size: number; length: number } {
	const h = raw[at];
	if ((h & 0x80) === 0) malformed('packet header');
	const left = raw.length - at;
	const need = (n: number) => {
		if (left < n) malformed('truncated header');
	};
	if ((h & 0x40) === 0) {
		const tag = (h & 0x3c) >> 2;
		switch (h & 3) {
			case 0:
				need(2);
				return { tag, size: 2, length: raw[at + 1] };
			case 1:
				need(3);
				return { tag, size: 3, length: (raw[at + 1] << 8) | raw[at + 2] };
			case 2:
				need(5);
				return { tag, size: 5, length: ((raw[at + 1] << 24) >>> 0) + ((raw[at + 2] << 16) | (raw[at + 3] << 8) | raw[at + 4]) };
		}
		return malformed('indeterminate length');
	}
	const tag = h & 0x3f;
	need(2);
	const b = raw[at + 1];
	if (b < 192) return { tag, size: 2, length: b };
	if (b < 224) {
		need(3);
		return { tag, size: 3, length: ((b - 192) << 8) + raw[at + 2] + 192 };
	}
	if (b === 255) {
		need(6);
		return { tag, size: 6, length: ((raw[at + 2] << 24) >>> 0) + ((raw[at + 3] << 16) | (raw[at + 4] << 8) | raw[at + 5]) };
	}
	return malformed('partial length');
}

export function splitPackets(raw: Uint8Array): RawPacket[] {
	const out: RawPacket[] = [];
	let at = 0;
	while (at < raw.length) {
		const { tag, size, length } = header(raw, at);
		if (raw.length - at - size < length) malformed('truncated packet');
		out.push({ tag, body: raw.subarray(at + size, at + size + length) });
		at += size + length;
	}
	return out;
}

function encodePacket(p: RawPacket): Uint8Array {
	const n = p.body.length;
	let hdr: number[];
	if (n < 192) hdr = [0xc0 | p.tag, n];
	else if (n < 8384) hdr = [0xc0 | p.tag, ((n - 192) >> 8) + 192, (n - 192) & 0xff];
	else hdr = [0xc0 | p.tag, 255, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
	return concat(new Uint8Array(hdr), p.body);
}

export function encodePackets(pkts: RawPacket[]): Uint8Array {
	return concat(...pkts.map(encodePacket));
}

export function withoutIdentities(pkts: RawPacket[]): RawPacket[] {
	const out: RawPacket[] = [];
	let inIdentity = false;
	for (const p of pkts) {
		if (p.tag === TAG.trust || p.tag === TAG.marker || p.tag === TAG.padding) continue;
		if (p.tag === TAG.userID || p.tag === TAG.userAttribute) {
			inIdentity = true;
			continue;
		}
		if (p.tag === TAG.signature && inIdentity) continue;
		inIdentity = false;
		out.push(p);
	}
	return out;
}

function identities(pkts: RawPacket[]): RawPacket[] {
	const out: RawPacket[] = [];
	let inIdentity = false;
	for (const p of pkts) {
		if (p.tag === TAG.userID || p.tag === TAG.userAttribute) {
			inIdentity = true;
			out.push(p);
		} else if (p.tag === TAG.signature && inIdentity) {
			out.push(p);
		} else if (p.tag !== TAG.trust && p.tag !== TAG.marker && p.tag !== TAG.padding) {
			inIdentity = false;
		}
	}
	return out;
}

function publicMaterial(pkts: RawPacket[]): RawPacket[] {
	const kept = withoutIdentities(pkts);
	if (kept.length === 0 || kept[0].tag !== TAG.publicKey) malformed('does not start with a public key');
	for (const p of kept.slice(1)) {
		if (p.tag === TAG.publicKey || p.tag === TAG.secretKey || p.tag === TAG.secretSubkey) malformed(`packet ${p.tag}`);
	}
	return kept;
}

export async function keyBytes(key: string | Uint8Array): Promise<Uint8Array> {
	const text = typeof key === 'string' ? key : null;
	const armored = text ?? (startsWithArmor(key as Uint8Array) ? new TextDecoder().decode(key as Uint8Array) : null);
	if (armored === null) return key as Uint8Array;
	if (armored.split('-----BEGIN PGP ').length > 2) malformed('more than one key');
	let data: unknown;
	try {
		({ data } = await openpgp.unarmor(armored, { ...openpgp.config }));
	} catch {
		return malformed('armor');
	}
	if (data instanceof Uint8Array) return data;
	return new Uint8Array(await new Response(data as ReadableStream<Uint8Array>).arrayBuffer());
}

function startsWithArmor(b: Uint8Array): boolean {
	const prefix = '-----BEGIN PGP';
	let i = 0;
	while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
	for (let j = 0; j < prefix.length; j++) if (b[i + j] !== prefix.charCodeAt(j)) return false;
	return true;
}

export async function keyMaterial(key: string | Uint8Array): Promise<Uint8Array> {
	const raw = await keyBytes(key);
	if (raw.length === 0) malformed('empty');
	return encodePackets(publicMaterial(splitPackets(raw)));
}

export async function keyMaterialDigest(key: string | Uint8Array): Promise<Uint8Array> {
	return sha256(await keyMaterial(key));
}

function parseMaterial(material: Uint8Array): RawPacket[] {
	const kept = publicMaterial(splitPackets(material));
	const canonical = encodePackets(kept);
	if (canonical.length !== material.length || canonical.some((b, i) => b !== material[i])) malformed('not in canonical form');
	return kept;
}

function startsWith(body: Uint8Array, prefix: Uint8Array): boolean {
	if (body.length <= prefix.length) return false;
	for (let i = 0; i < prefix.length; i++) if (body[i] !== prefix[i]) return false;
	return true;
}

function secretFor(publicPacket: RawPacket, secrets: RawPacket[]): RawPacket | null {
	const want = publicPacket.tag === TAG.publicSubkey ? TAG.secretSubkey : TAG.secretKey;
	return secrets.find((s) => s.tag === want && startsWith(s.body, publicPacket.body)) ?? null;
}

function samePacket(a: RawPacket, b: RawPacket): boolean {
	return a.tag === b.tag && a.body.length === b.body.length && a.body.every((x, i) => x === b.body[i]);
}

export async function privateMatchesMaterial(material: Uint8Array, privateKey: string | Uint8Array): Promise<boolean> {
	const want = parseMaterial(material);
	const got = withoutIdentities(splitPackets(await keyBytes(privateKey)));
	if (want.length !== got.length) return false;
	return want.every((m, i) => {
		if (m.tag === TAG.publicKey || m.tag === TAG.publicSubkey) return secretFor(m, [got[i]]) !== null;
		return samePacket(m, got[i]);
	});
}

export function subkeyCount(material: Uint8Array): number {
	return parseMaterial(material).filter((p) => p.tag === TAG.publicSubkey).length;
}

export async function spliceIdentities(
	material: Uint8Array,
	certifiedKey: string | Uint8Array,
	storedPrivateKey: string | Uint8Array
): Promise<{ publicKey: Uint8Array; privateKey: Uint8Array }> {
	const mat = parseMaterial(material);
	const idents = identities(splitPackets(await keyBytes(certifiedKey)));
	if (idents.length === 0) malformed('no user ids');
	const at = mat.findIndex((p) => p.tag === TAG.publicSubkey);
	const cut = at === -1 ? mat.length : at;
	const pub = [...mat.slice(0, cut), ...idents, ...mat.slice(cut)];
	const secrets = withoutIdentities(splitPackets(await keyBytes(storedPrivateKey)));
	const priv = pub.map((p) => {
		if (p.tag !== TAG.publicKey && p.tag !== TAG.publicSubkey) return p;
		const s = secretFor(p, secrets);
		if (!s) throw new KeyMaterialError('secret_missing', 'private key lacks a secret key packet of the material');
		return s;
	});
	return { publicKey: encodePackets(pub), privateKey: encodePackets(priv) };
}
