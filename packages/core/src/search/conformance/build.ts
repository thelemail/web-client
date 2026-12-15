import { decodeVectors, encodeVectors, partsDigest, toLocal, VectorsError, type LocalPart, type PortablePassage, type VectorsPayload } from '../artifacts/vectors';
import { encodeHalf, toHalf, VECTOR_BYTES } from '../model/pool';
import { Field } from '../sqlite/types';
import { DIGEST_CASES, HALF_INPUTS, LABELS } from './cases';

export interface WirePassage {
	field: number;
	attachmentId: string | null;
	place: string | null;
	refs: { part: number; start: number; end: number }[];
	vector: string;
}

export interface WirePayload {
	epoch: number;
	parts: number;
	digest: string;
	passages: WirePassage[];
}

export interface CodecCase {
	name: string;
	payload: WirePayload;
	bytes: string;
}

export interface RejectedCase {
	name: string;
	bytes: string;
	error: string;
}

export interface LocalCase {
	name: string;
	bytes: string;
	parts: { field: number; text: string }[];
	ok: boolean;
}

export function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function unhex(text: string): Uint8Array {
	const out = new Uint8Array(text.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
	return out;
}

export function floatOfBits(bits: number): number {
	return new Float32Array(new Uint32Array([bits]).buffer)[0];
}

export function halfCases(): [number, number][] {
	return HALF_INPUTS.map((bits) => [bits, toHalf(floatOfBits(bits))]);
}

export async function digestCases(): Promise<{ parts: [number, string][]; h: string }[]> {
	const out = [];
	for (const parts of DIGEST_CASES) out.push({ parts, h: await partsDigest(parts.map(([field, text], i) => ({ id: i + 1, field: field as Field, text }))) });
	return out;
}

export function toWire(p: VectorsPayload): WirePayload {
	return { ...p, passages: p.passages.map((x) => ({ ...x, refs: x.refs.map((r) => ({ ...r })), vector: hex(x.vector) })) };
}

export function fromWire(p: WirePayload): VectorsPayload {
	return {
		...p,
		passages: p.passages.map((x): PortablePassage => ({ field: x.field as Field, attachmentId: x.attachmentId, place: x.place, refs: x.refs, vector: unhex(x.vector) }))
	};
}

function raw(json: string, vectors: Uint8Array[] = []): Uint8Array {
	const body = new TextEncoder().encode(json);
	const out = new Uint8Array(4 + body.length + vectors.length * VECTOR_BYTES);
	new DataView(out.buffer).setUint32(0, body.length);
	out.set(body, 4);
	vectors.forEach((v, i) => out.set(v, 4 + body.length + i * VECTOR_BYTES));
	return out;
}

function scaled(vector: Float32Array, by: number): Uint8Array {
	return encodeHalf(Float32Array.from(vector, (x) => x * by));
}

export function codecCases(epoch: number, digest: string, vectors: Float32Array[]): CodecCase[] {
	const [a, b, c] = vectors.map((v) => encodeHalf(v));
	const payloads: [string, VectorsPayload][] = [
		['empty', { epoch, parts: 0, digest, passages: [] }],
		['single', { epoch, parts: 1, digest, passages: [{ field: Field.body, attachmentId: null, place: null, refs: [{ part: 0, start: 0, end: 71 }], vector: a }] }],
		[
			'labels',
			{
				epoch,
				parts: 4,
				digest,
				passages: [
					{ field: Field.body, attachmentId: null, place: null, refs: [{ part: 0, start: 0, end: 34 }, { part: 2, start: 3, end: 40 }], vector: a },
					{ field: Field.attachmentText, attachmentId: 'att-1 "ü" \\ 😀', place: 'page 2', refs: [{ part: 3, start: 0, end: 12 }], vector: b },
					{ field: Field.attachmentText, attachmentId: LABELS.exact, place: LABELS.astralExact, refs: [], vector: c },
					{ field: Field.signature, attachmentId: null, place: '\u0001\u001f\u007f', refs: [{ part: 1, start: 5, end: 5 }], vector: a }
				]
			}
		]
	];
	return payloads.map(([name, payload]) => ({ name, payload: toWire(payload), bytes: hex(encodeVectors(payload)) }));
}

export function rejectedCases(epoch: number, digest: string, vector: Float32Array): RejectedCase[] {
	const v = encodeHalf(vector);
	const entry = (field: number, a: unknown = null, p: unknown = null, refs: unknown = [[0, 0, 1]]) => [field, a, p, refs];
	const wire = (over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, e: epoch, n: 1, h: digest, p: [entry(Field.body)], ...over });
	const cases: [string, Uint8Array][] = [
		['short', new Uint8Array([0, 0, 0])],
		['overlong header', raw(wire()).slice(0, 20)],
		['not utf-8', raw('\u0000').map((x, i) => (i === 4 ? 0xff : x))],
		['not json', raw('{"v":1', [v])],
		['not an object', raw('[1]', [v])],
		['version', raw(wire({ v: 2 }), [v])],
		['negative epoch', raw(wire({ e: -1 }), [v])],
		['fractional epoch', raw(wire({ e: 1.5 }), [v])],
		['too many parts', raw(wire({ n: 100_001 }), [v])],
		['uppercase digest', raw(wire({ h: digest.toUpperCase() }), [v])],
		['short digest', raw(wire({ h: digest.slice(2) }), [v])],
		['too many passages', raw(wire({ p: Array.from({ length: 1025 }, () => entry(Field.body)) }))],
		['missing vector', raw(wire())],
		['extra vector', raw(wire(), [v, v])],
		['short entry', raw(wire({ p: [[Field.body, null, null]] }), [v])],
		['refs not a list', raw(wire({ p: [[Field.body, null, null, 3]] }), [v])],
		['field outside recipe', raw(wire({ p: [entry(Field.subject)] }), [v])],
		['field as string', raw(wire({ p: [entry('3' as unknown as number)] }), [v])],
		['ref end before start', raw(wire({ p: [entry(Field.body, null, null, [[0, 5, 4]])] }), [v])],
		['ref part out of range', raw(wire({ p: [entry(Field.body, null, null, [[1, 0, 1]])] }), [v])],
		['ref short', raw(wire({ p: [entry(Field.body, null, null, [[0, 1]])] }), [v])],
		['label too long', raw(wire({ p: [entry(Field.attachmentText, LABELS.over)] }), [v])],
		['astral label too long', raw(wire({ p: [entry(Field.attachmentText, null, LABELS.astralOver)] }), [v])],
		['label not a string', raw(wire({ p: [entry(Field.attachmentText, 7)] }), [v])],
		['vector not unit', raw(wire(), [scaled(vector, 0.5)])],
		['vector not finite', raw(wire(), [new Uint8Array(VECTOR_BYTES).fill(0x7c, 1, 2)])]
	];
	return cases.map(([name, bytes]) => {
		try {
			decodeVectors(bytes);
		} catch (error) {
			if (error instanceof VectorsError) return { name, bytes: hex(bytes), error: error.message };
			throw error;
		}
		throw new Error(`${name} decoded`);
	});
}

export function localCases(epoch: number, digest: string, vector: Float32Array): LocalCase[] {
	const v = encodeHalf(vector);
	const parts = [
		{ field: Field.body, text: 'Hello 😀 world' },
		{ field: Field.attachmentText, text: 'Ünïcödé' }
	];
	const payload = (refs: { part: number; start: number; end: number }[], n = 2): VectorsPayload => ({
		epoch,
		parts: n,
		digest,
		passages: [{ field: Field.body, attachmentId: null, place: null, refs, vector: v }]
	});
	const cases: [string, VectorsPayload][] = [
		['utf-16 end', payload([{ part: 0, start: 0, end: 14 }, { part: 1, start: 0, end: 7 }])],
		['past utf-16 end', payload([{ part: 0, start: 0, end: 15 }])],
		['part count differs', payload([{ part: 0, start: 0, end: 1 }], 1)]
	];
	const local: LocalPart[] = parts.map((p, i) => ({ id: 10 + i, field: p.field, text: p.text }));
	return cases.map(([name, p]) => {
		const bytes = encodeVectors(p);
		return { name, bytes: hex(bytes), parts, ok: toLocal(decodeVectors(bytes), local) !== null };
	});
}
