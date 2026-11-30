export const TAG = {
	pkesk: 1,
	signature: 2,
	skesk: 3,
	onePassSignature: 4,
	compressed: 8,
	sed: 9,
	marker: 10,
	literal: 11,
	trust: 12,
	seipd: 18,
	padding: 21
} as const;

const DATA_TAGS = new Set<number>([TAG.compressed, TAG.sed, TAG.literal, TAG.seipd, 20]);
const KNOWN_OUT_OF_PLACE = new Set<number>([TAG.signature, TAG.onePassSignature, TAG.compressed, TAG.literal, 5, 6, 7, 13, 14, 17]);

export type Reason =
	| 'profile_violation'
	| 'unsupported'
	| 'trailing_data'
	| 'malformed'
	| 'integrity'
	| 'too_many_recipients'
	| 'resource_limit'
	| 'no_matching_key'
	| 'external_profile_required';

export class PgpProfileError extends Error {
	readonly reason: Reason;
	readonly field?: string;
	readonly tag?: number;
	readonly limit?: 'size' | 'ratio' | 'nesting';
	readonly index?: number;

	constructor(reason: Reason, detail: string, extra: { field?: string; tag?: number; limit?: 'size' | 'ratio' | 'nesting'; index?: number } = {}) {
		super(`pgp: ${reason}: ${detail}`);
		this.reason = reason;
		this.field = extra.field;
		this.tag = extra.tag;
		this.limit = extra.limit;
		this.index = extra.index;
	}
}

export interface Packet {
	tag: number;
	start: number;
	end: number;
	body: Uint8Array;
}

export class Truncated extends Error {}
export class Unparsable extends Error {}

function concat(parts: Uint8Array[]): Uint8Array {
	if (parts.length === 1) return parts[0];
	let n = 0;
	for (const p of parts) n += p.byteLength;
	const out = new Uint8Array(n);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.byteLength;
	}
	return out;
}

function need(bytes: Uint8Array, at: number, n: number): void {
	if (at + n > bytes.byteLength) throw new Truncated('packet runs past the end of the input');
}

export function readPacket(bytes: Uint8Array, at: number): Packet {
	need(bytes, at, 1);
	const b0 = bytes[at];
	if ((b0 & 0x80) === 0) throw new Unparsable('tag byte without the high bit');
	let pos = at + 1;
	if ((b0 & 0x40) === 0) {
		const tag = (b0 >> 2) & 0x0f;
		const lenType = b0 & 3;
		let len: number;
		if (lenType === 3) {
			len = bytes.byteLength - pos;
		} else {
			const n = [1, 2, 4][lenType];
			need(bytes, pos, n);
			len = 0;
			for (let i = 0; i < n; i++) len = len * 256 + bytes[pos + i];
			pos += n;
		}
		need(bytes, pos, len);
		return { tag, start: at, end: pos + len, body: bytes.subarray(pos, pos + len) };
	}
	const tag = b0 & 0x3f;
	const parts: Uint8Array[] = [];
	for (let first = true; ; first = false) {
		need(bytes, pos, 1);
		const o1 = bytes[pos++];
		let len: number;
		let partial = false;
		if (o1 < 192) {
			len = o1;
		} else if (o1 < 224) {
			need(bytes, pos, 1);
			len = ((o1 - 192) << 8) + bytes[pos++] + 192;
		} else if (o1 === 255) {
			need(bytes, pos, 4);
			len = ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
			pos += 4;
		} else {
			if (first && !DATA_TAGS.has(tag)) throw new Unparsable('partial length on a non-data packet');
			len = 1 << (o1 & 0x1f);
			partial = true;
		}
		need(bytes, pos, len);
		parts.push(bytes.subarray(pos, pos + len));
		pos += len;
		if (!partial) break;
	}
	return { tag, start: at, end: pos, body: concat(parts) };
}

export interface Pkesk {
	version: number;
	keyVersion: number;
	fingerprint: Uint8Array;
	keyId: Uint8Array;
	algorithm: number;
}

export interface Seipd {
	version: number;
	cipher: number;
	aead: number;
	chunkSizeByte: number;
}

function parsePkesk(body: Uint8Array): Pkesk {
	if (body.byteLength < 1) throw new Truncated('empty PKESK');
	const version = body[0];
	if (version === 3) {
		if (body.byteLength < 10) throw new Truncated('short v3 PKESK');
		return { version, keyVersion: 0, fingerprint: new Uint8Array(), keyId: body.subarray(1, 9), algorithm: body[9] };
	}
	if (version === 6) {
		if (body.byteLength < 2) throw new Truncated('short v6 PKESK');
		const count = body[1];
		if (body.byteLength < 2 + count + 1) throw new Truncated('short v6 PKESK');
		if (count === 0) return { version, keyVersion: 0, fingerprint: new Uint8Array(), keyId: new Uint8Array(8), algorithm: body[2] };
		const keyVersion = body[2];
		const fingerprint = body.subarray(3, 2 + count);
		const keyId = keyVersion === 6 ? fingerprint.subarray(0, 8) : fingerprint.subarray(fingerprint.byteLength - 8);
		return { version, keyVersion, fingerprint, keyId, algorithm: body[2 + count] };
	}
	throw new PgpProfileError('unsupported', `PKESK v${version}`, { tag: TAG.pkesk });
}

function parseSeipd(body: Uint8Array): Seipd {
	if (body.byteLength < 1) throw new Truncated('empty SEIPD');
	const version = body[0];
	if (version === 1) return { version, cipher: 0, aead: 0, chunkSizeByte: 0 };
	if (version === 2) {
		if (body.byteLength < 4 + 32) throw new Truncated('short v2 SEIPD');
		return { version, cipher: body[1], aead: body[2], chunkSizeByte: body[3] };
	}
	throw new PgpProfileError('unsupported', `SEIPD v${version}`, { tag: TAG.seipd });
}

export interface Suite {
	profile: string;
	cipher: number;
	aead: number;
	chunkSizeByte: number;
	encryptAlgorithm: number;
	exclusive: boolean;
}

export interface ScanPolicy {
	strict?: Suite;
	scope: string;
	maxPkesk: number;
	allowNoise: boolean;
}

export interface Outer {
	pkesks: Pkesk[];
	seipd: Seipd;
	pkeskBytes: Uint8Array[];
	seipdBytes: Uint8Array;
}

export function violation(policy: { strict?: Suite }, field: string, got: string): PgpProfileError {
	return policy.strict
		? new PgpProfileError('profile_violation', `${field} violates ${policy.strict.profile}: ${got}`, { field })
		: new PgpProfileError('unsupported', `${field}: ${got}`);
}

function malformed(err: unknown): PgpProfileError {
	if (err instanceof PgpProfileError) return err;
	return new PgpProfileError('malformed', err instanceof Error ? err.message : String(err));
}

export function checkSeipd(suite: Suite, s: Seipd): PgpProfileError | null {
	const p = { strict: suite };
	if (s.version !== 2) return violation(p, 'seipd', `v${s.version}`);
	if (s.cipher !== suite.cipher) return violation(p, 'cipher', String(s.cipher));
	if (s.aead !== suite.aead) return violation(p, 'aeadMode', String(s.aead));
	if (s.chunkSizeByte !== suite.chunkSizeByte) return violation(p, 'aeadChunkBytes', String(s.chunkSizeByte));
	return null;
}

export function scanOuter(bytes: Uint8Array, policy: ScanPolicy): Outer {
	const pkesks: Pkesk[] = [];
	const pkeskBytes: Uint8Array[] = [];
	let seipd: Seipd | null = null;
	let seipdBytes: Uint8Array = new Uint8Array();
	let at = 0;
	while (!seipd) {
		if (at >= bytes.byteLength) throw violation(policy, 'grammar', 'no encrypted data');
		let p: Packet;
		try {
			p = readPacket(bytes, at);
		} catch (err) {
			throw malformed(err);
		}
		at = p.end;
		switch (p.tag) {
			case TAG.pkesk: {
				let parsed: Pkesk;
				try {
					parsed = parsePkesk(p.body);
				} catch (err) {
					throw malformed(err);
				}
				pkesks.push(parsed);
				pkeskBytes.push(bytes.subarray(p.start, p.end));
				if (pkesks.length > policy.maxPkesk) {
					throw new PgpProfileError('too_many_recipients', `more than ${policy.maxPkesk} for ${policy.scope}`);
				}
				break;
			}
			case TAG.seipd:
				try {
					seipd = parseSeipd(p.body);
				} catch (err) {
					throw malformed(err);
				}
				seipdBytes = bytes.subarray(p.start, p.end);
				break;
			case TAG.marker:
			case TAG.padding:
				if (!policy.allowNoise) throw violation(policy, 'grammar', p.tag === TAG.marker ? 'marker' : 'padding');
				break;
			case TAG.skesk:
				throw new PgpProfileError('unsupported', 'password-encrypted session key', { tag: TAG.skesk });
			default:
				if (KNOWN_OUT_OF_PLACE.has(p.tag)) throw violation(policy, 'grammar', `tag ${p.tag} before encrypted data`);
				if (p.tag === TAG.trust || p.tag >= 40) {
					if (policy.allowNoise) break;
					throw new PgpProfileError('unsupported', `unknown packet ${p.tag}`, { tag: p.tag });
				}
				throw new PgpProfileError('unsupported', `critical unknown packet ${p.tag}`, { tag: p.tag });
		}
	}
	while (at < bytes.byteLength) {
		let p: Packet;
		try {
			p = readPacket(bytes, at);
		} catch {
			throw new PgpProfileError('trailing_data', 'unexpected bytes after the message');
		}
		if (policy.allowNoise && p.tag === TAG.padding) {
			at = p.end;
			continue;
		}
		throw new PgpProfileError('trailing_data', 'unexpected bytes after the message');
	}
	if (pkesks.length === 0) throw violation(policy, 'grammar', 'no public-key encrypted session key');
	if (policy.strict) {
		for (const k of pkesks) {
			if (k.version !== 6) throw violation(policy, 'pkesk', `v${k.version}`);
			if (k.keyVersion === 0) throw violation(policy, 'pkesk', 'anonymous recipient');
			if (policy.strict.exclusive && k.algorithm !== policy.strict.encryptAlgorithm) {
				throw violation(policy, 'pkesk', `algo ${k.algorithm}`);
			}
		}
		const bad = checkSeipd(policy.strict, seipd);
		if (bad) throw bad;
	}
	return { pkesks, seipd, pkeskBytes, seipdBytes };
}

export function conforms(outer: Outer, suite: Suite): boolean {
	return (
		outer.pkesks.every((k) => k.version === 6 && k.keyVersion !== 0 && (!suite.exclusive || k.algorithm === suite.encryptAlgorithm)) &&
		checkSeipd(suite, outer.seipd) === null
	);
}

export function splitPackets(bytes: Uint8Array): Packet[] {
	const out: Packet[] = [];
	let at = 0;
	while (at < bytes.byteLength) {
		const p = readPacket(bytes, at);
		out.push(p);
		at = p.end;
	}
	return out;
}
