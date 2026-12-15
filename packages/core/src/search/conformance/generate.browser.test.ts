/// <reference path="../model/virtual.d.ts" />
import manifest from 'virtual:model-assets';
import { describe, it } from 'vitest';
import { commands, server } from 'vitest/browser';
import { browserAssetDeps } from '../model/assets';
import { Embedder, ModelError } from '../model/engine';
import { epochInput, semanticEpoch } from '../model/epoch';
import { codecCases, digestCases, halfCases, localCases, rejectedCases } from './build';
import { QUERIES, RECIPE_CASES } from './cases';
import { exactFloat, TOLERANCE, type ConformanceFile, type QueryExpectation, type RecipeExpectation } from './file';

declare module 'vitest/browser' {
	interface BrowserCommands {
		conformanceTarget: () => Promise<string | null>;
		writeConformance: (text: string) => Promise<null>;
	}
}

const floats = (v: Float32Array) => Array.from(v, exactFloat);

describe('search conformance generator', () => {
	it('writes the vectors section from the reference implementation', async () => {
		if (server.browser !== 'chromium' || !(await commands.conformanceTarget())) return;
		const embedder = await Embedder.load(manifest, browserAssetDeps, () => undefined);
		const recipe: RecipeExpectation[] = [];
		for (const { name, input } of RECIPE_CASES) {
			let passages;
			try {
				passages = embedder.passages(input);
			} catch (error) {
				if (error instanceof ModelError && error.reason === 'tooMany') {
					recipe.push({ name, input, expect: { ok: false, reason: 'tooMany' } });
					continue;
				}
				throw error;
			}
			const expected = [];
			for (const p of passages) expected.push({ field: p.field, attachmentId: p.attachmentId, place: p.place, ids: p.ids, refs: p.refs, vector: floats(await embedder.vector(p.ids)) });
			recipe.push({ name, input, expect: { ok: true, passages: expected } });
		}
		const queries: QueryExpectation[] = [];
		for (const text of QUERIES) {
			try {
				const ids = embedder.queryInput(text);
				queries.push({ text, ids, vector: floats(await embedder.vector(ids)) });
			} catch (error) {
				if (error instanceof ModelError && error.reason === 'tooLong') queries.push({ text, error: 'tooLong' });
				else throw error;
			}
		}
		await embedder.release();
		const epoch = await semanticEpoch(manifest.hash);
		const digests = await digestCases();
		const digest = digests[1].h;
		const vectors = recipe.flatMap((r) => (r.expect.ok ? r.expect.passages : [])).map((p) => Float32Array.from(p.vector));
		const file: ConformanceFile = {
			version: 1,
			vectors: {
				manifest: { hash: manifest.hash, epochInput: epochInput(manifest.hash), epoch, modelId: parseInt(manifest.hash.slice(0, 12), 16) },
				tolerance: TOLERANCE,
				recipe,
				queries,
				half: halfCases(),
				digests,
				codec: codecCases(epoch, digest, vectors.slice(0, 3)),
				rejected: rejectedCases(epoch, digest, vectors[0]),
				local: localCases(epoch, digest, vectors[1])
			}
		};
		await commands.writeConformance(`${JSON.stringify(file)}\n`);
	}, 600_000);
});
