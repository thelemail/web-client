import type { BindValue } from '@thelemail/sqlite-wasm';
import { SourceKind } from '../sqlite/types';

export const ClaimKind = { document: 1, vectors: 2, ocr: 3 } as const;
export type ClaimKind = (typeof ClaimKind)[keyof typeof ClaimKind];

export interface ShareGate {
	fresh: number;
}

export function shareFilter(alias: string, gate: ShareGate | null, kind: ClaimKind): { sql: string; bind: BindValue[] } {
	if (!gate) return { sql: '', bind: [] };
	const rejected =
		kind === ClaimKind.document
			? `EXISTS (SELECT 1 FROM artifact_index a WHERE a.kind = ${alias}.kind AND a.source_id = ${alias}.source_id AND a.content_rev = ${alias}.content_rev AND a.state = 2)`
			: `EXISTS (SELECT 1 FROM vector_index v WHERE v.source_id = ${alias}.source_id AND v.content_rev = ${alias}.content_rev AND v.state = 2)`;
	return {
		sql: ` AND (${alias}.kind != ${SourceKind.message} OR ${alias}.stored_at > ? OR ${rejected}
			OR EXISTS (SELECT 1 FROM held_claims h WHERE h.kind = ${kind} AND h.source_id = ${alias}.source_id AND h.content_rev = ${alias}.content_rev))`,
		bind: [gate.fresh]
	};
}
