import type { EmbedInput } from '../model/protocol';
import type { PassageRef } from '../model/recipe';
import type { CodecCase, LocalCase, RejectedCase } from './build';

export interface ExpectedPassage {
	field: number;
	attachmentId: string | null;
	place: string | null;
	ids: number[];
	refs: PassageRef[];
	vector: number[];
}

export interface RecipeExpectation {
	name: string;
	input: EmbedInput;
	expect: { ok: true; passages: ExpectedPassage[] } | { ok: false; reason: 'tooMany' };
}

export interface QueryExpectation {
	text: string;
	ids?: number[];
	vector?: number[];
	error?: 'tooLong';
}

export interface VectorsSection {
	manifest: { hash: string; epochInput: string; epoch: number; modelId: number };
	tolerance: { dot: number; maxAbs: number; norm: number };
	recipe: RecipeExpectation[];
	queries: QueryExpectation[];
	half: [number, number][];
	digests: { parts: [number, string][]; h: string }[];
	codec: CodecCase[];
	rejected: RejectedCase[];
	local: LocalCase[];
}

export interface ConformanceFile {
	version: 1;
	vectors: VectorsSection;
}

export const TOLERANCE = { dot: 0.9999, maxAbs: 1e-3, norm: 1e-5 };

export function exactFloat(x: number): number {
	return Number(x.toPrecision(9));
}
