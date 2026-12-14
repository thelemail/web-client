/// <reference path="../model/virtual.d.ts" />
import manifest from 'virtual:model-assets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pinned from '../../interop/vectors/search-conformance-v1.json';
import { browserAssetDeps } from '../model/assets';
import { Embedder, ModelError } from '../model/engine';
import type { ConformanceFile } from './file';

const section = (pinned as unknown as ConformanceFile).vectors;
let embedder: Embedder;

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
	let s = 0;
	for (let i = 0; i < a.length; i++) s += a[i] * b[i];
	return s;
}

function close(name: string, got: Float32Array, want: number[]): void {
	expect(Math.abs(Math.sqrt(dot(got, got)) - 1), name).toBeLessThan(section.tolerance.norm);
	expect(dot(got, want), name).toBeGreaterThan(section.tolerance.dot);
	expect(Math.max(...Array.from(got, (x, i) => Math.abs(x - want[i]))), name).toBeLessThan(section.tolerance.maxAbs);
}

beforeAll(async () => {
	embedder = await Embedder.load(manifest, browserAssetDeps, () => undefined);
}, 300_000);

afterAll(() => embedder?.release());

describe('search conformance: vectors section with the model', () => {
	it('uses the pinned manifest', () => {
		expect(manifest.hash).toBe(section.manifest.hash);
	});

	it('chunks every recipe case into the expected passages', () => {
		for (const c of section.recipe) {
			if (!c.expect.ok) {
				expect(() => embedder.passages(c.input), c.name).toThrow(ModelError);
				continue;
			}
			const got = embedder.passages(c.input);
			expect(
				got.map((p) => ({ field: p.field, attachmentId: p.attachmentId, place: p.place, ids: p.ids, refs: p.refs })),
				c.name
			).toEqual(c.expect.passages.map(({ vector: _, ...rest }) => rest));
		}
	});

	it('embeds every passage within tolerance', async () => {
		for (const c of section.recipe) {
			if (!c.expect.ok) continue;
			for (const [i, p] of c.expect.passages.entries()) close(`${c.name} ${i}`, await embedder.vector(p.ids), p.vector);
		}
	}, 300_000);

	it('embeds queries within tolerance and refuses long ones', async () => {
		for (const q of section.queries) {
			if (q.error) {
				expect(() => embedder.queryInput(q.text), q.text.slice(0, 20)).toThrow(ModelError);
				continue;
			}
			expect(embedder.queryInput(q.text)).toEqual(q.ids);
			close(q.text, await embedder.query(q.text), q.vector!);
		}
	}, 120_000);
});
