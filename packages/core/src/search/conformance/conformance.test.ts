// @vitest-environment node
import { describe, expect, it } from 'vitest';
import raw from '../../interop/vectors/search-conformance-v1.json?raw';
import { decodeVectors, encodeVectors, partsDigest, toLocal, VectorsError } from '../artifacts/vectors';
import { decodeHalf, toHalf } from '../model/pool';
import { epochInput, semanticEpoch } from '../model/epoch';
import type { Field } from '../sqlite/types';
import { floatOfBits, fromWire, hex, unhex } from './build';
import type { ConformanceFile } from './file';

const DIGEST = '14e43e73835d790323bb8221ca622975cef2f261f0bd4a186a54026267446879';

async function sha256(text: string): Promise<string> {
	return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

const file = JSON.parse(raw) as ConformanceFile;
const section = file.vectors;

describe('search conformance: vectors section', () => {
	it('is the pinned file', async () => {
		expect(await sha256(raw)).toBe(DIGEST);
		expect(file.version).toBe(1);
	});

	it('derives the semantic epoch from the manifest hash', async () => {
		expect(epochInput(section.manifest.hash)).toBe(section.manifest.epochInput);
		expect(await semanticEpoch(section.manifest.hash)).toBe(section.manifest.epoch);
		expect(parseInt(section.manifest.hash.slice(0, 12), 16)).toBe(section.manifest.modelId);
	});

	it('rounds to half precision bit for bit', () => {
		for (const [bits, half] of section.half) expect(toHalf(floatOfBits(bits)), bits.toString(16)).toBe(half);
	});

	it('digests the embedded parts', async () => {
		for (const { parts, h } of section.digests) expect(await partsDigest(parts.map(([field, text], i) => ({ id: i, field: field as Field, text })))).toBe(h);
	});

	it('encodes and decodes payloads byte for byte', () => {
		for (const c of section.codec) {
			const payload = fromWire(c.payload);
			expect(hex(encodeVectors(payload)), c.name).toBe(c.bytes);
			const decoded = decodeVectors(unhex(c.bytes));
			expect(hex(encodeVectors(decoded)), c.name).toBe(c.bytes);
			expect(decoded.passages.map((p) => hex(p.vector))).toEqual(c.payload.passages.map((p) => p.vector));
		}
	});

	it('rejects malformed payloads', () => {
		for (const c of section.rejected) {
			let error: unknown;
			try {
				decodeVectors(unhex(c.bytes));
			} catch (e) {
				error = e;
			}
			expect(error, c.name).toBeInstanceOf(VectorsError);
			expect((error as Error).message, c.name).toBe(c.error);
		}
	});

	it('maps refs onto local parts by utf-16 length', () => {
		for (const c of section.local) {
			const local = c.parts.map((p, i) => ({ id: i + 1, field: p.field as Field, text: p.text }));
			expect(toLocal(decodeVectors(unhex(c.bytes)), local) !== null, c.name).toBe(c.ok);
		}
	});

	it('keeps decoded vectors finite and unit length', () => {
		for (const c of section.codec)
			for (const p of decodeVectors(unhex(c.bytes)).passages) {
				const v = decodeHalf(p.vector);
				expect(Math.abs(Math.hypot(...v) - 1)).toBeLessThan(0.01);
			}
	});
});
