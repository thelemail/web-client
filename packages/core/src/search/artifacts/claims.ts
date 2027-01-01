import type { BindValue, Database } from '@thelemail/sqlite-wasm';
import type { SearchClaimFailurePage, SearchClaimItem, SearchClaimKind, SearchClaimReport } from '../../api/types';
import { EXTRACTOR_EPOCH } from '../extract/epochs';
import type { JobContext, JobFactory } from '../runtime/host';
import type { StepOutcome } from '../runtime/scheduler';
import { Coverage, Dimension, SourceKind } from '../sqlite/types';
import { backoffDelay } from '../sync/backoff';
import { BODY_JOB, OCR_JOB } from '../sync/jobs';
import type { BridgeFailure, BridgeResult } from '../sync/protocol';
import { ArtifactState, QueueKind } from '../sync/store';
import { CLAIMS_JOB, UUID_RE, retryAfter, type SyncSession } from './jobs';
import { ClaimKind } from './share';

export { CLAIMS_JOB };
export { ClaimKind, shareFilter, type ShareGate } from './share';

export const EMBEDDINGS_JOB = 'embeddings';


const KIND_OF: Record<SearchClaimKind, ClaimKind> = { document: ClaimKind.document, vectors: ClaimKind.vectors, ocr: ClaimKind.ocr };
const NAME_OF: Record<ClaimKind, SearchClaimKind> = { 1: 'document', 2: 'vectors', 3: 'ocr' };

const DOCUMENT_BATCH = 50;
const VECTOR_BATCH = 20;
const OCR_BATCH = 50;
const RENEW_BEFORE_MS = 5 * 60_000;
const IDLE_MS = 60_000;
const FAILED_MS = 10 * 60_000;
const PAUSE_MIN_MS = 15_000;
const PAUSE_MAX_MS = 10 * 60_000;
const REASON = /^[a-z][A-Za-z]{0,31}$/;
const FRESH = 'share-fresh';


export interface HeldRow {
	kind: ClaimKind;
	sourceId: string;
	contentRev: number;
	claimId: string;
	expiresAt: number;
}

export type Settlement = { row: HeldRow; outcome: 'done' } | { row: HeldRow; outcome: 'released' } | { row: HeldRow; outcome: 'failed'; reason: string };

function reasonCode(raw: unknown, fallback: string): string {
	return typeof raw === 'string' && REASON.test(raw) ? raw : fallback;
}

export class ClaimStore {
	#db: Database;

	constructor(db: Database) {
		this.#db = db;
	}

	#exec(sql: string, bind: BindValue[] = []): void {
		this.#db.exec({ sql, bind });
	}

	#rows(sql: string, bind: BindValue[] = []): unknown[][] {
		return this.#db.selectArrays(sql, bind) as unknown[][];
	}

	clear(): void {
		this.#exec('DELETE FROM held_claims');
	}

	hold(claimId: string, expiresAt: number, items: readonly SearchClaimItem[]): void {
		for (const i of items) {
			if (i.sourceKind !== 'message' || !UUID_RE.test(i.sourceId)) continue;
			this.#exec(
				`INSERT INTO held_claims (kind, source_id, content_rev, claim_id, expires_at) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT (kind, source_id) DO UPDATE SET content_rev = excluded.content_rev, claim_id = excluded.claim_id, expires_at = excluded.expires_at`,
				[KIND_OF[i.kind], i.sourceId, i.contentRevision, claimId, expiresAt]
			);
			if (i.kind === 'ocr') {
				this.#exec(
					`UPDATE attachment_queue SET ocr_next_at = 0 WHERE kind = ? AND source_id = ? AND content_rev = ? AND ocr_state = 0`,
					[QueueKind.message, i.sourceId, i.contentRevision]
				);
			} else if (i.kind === 'document') {
				this.#exec(
					`UPDATE source_queue SET artifact_state = ?, upload_at = 0
					WHERE kind = ? AND source_id = ? AND content_rev = ? AND state = 0 AND extracted_rev = content_rev AND body_state = ? AND artifact_state = ?`,
					[ArtifactState.due, QueueKind.message, i.sourceId, i.contentRevision, Coverage.complete, ArtifactState.clean]
				);
			} else {
				this.#exec(
					`UPDATE vector_uploads SET state = ?, upload_at = 0 WHERE state = ? AND source = (
						SELECT s.id FROM sources s JOIN coverage c ON c.source = s.id AND c.dimension = ? AND c.state = ?
						WHERE s.kind = ? AND s.source_id = ? AND s.content_rev = ?)`,
					[ArtifactState.due, ArtifactState.clean, Dimension.semantic, Coverage.complete, SourceKind.message, i.sourceId, i.contentRevision]
				);
			}
		}
	}

	held(): HeldRow[] {
		return this.#rows('SELECT kind, source_id, content_rev, claim_id, expires_at FROM held_claims').map((r) => ({
			kind: r[0] as ClaimKind,
			sourceId: r[1] as string,
			contentRev: r[2] as number,
			claimId: r[3] as string,
			expiresAt: r[4] as number
		}));
	}

	count(): number {
		return Number(this.#db.selectValue('SELECT count(*) FROM held_claims'));
	}

	drop(rows: readonly HeldRow[]): void {
		for (const r of rows) this.#exec('DELETE FROM held_claims WHERE kind = ? AND source_id = ? AND claim_id = ?', [r.kind, r.sourceId, r.claimId]);
	}

	expire(now: number): void {
		this.#exec('DELETE FROM held_claims WHERE expires_at <= ?', [now]);
	}

	extend(claimId: string, expiresAt: number): void {
		this.#exec('UPDATE held_claims SET expires_at = ? WHERE claim_id = ?', [expiresAt, claimId]);
	}

	forget(claimId: string): void {
		this.#exec('DELETE FROM held_claims WHERE claim_id = ?', [claimId]);
	}

	settle(): Settlement[] {
		const out: Settlement[] = [];
		for (const row of this.held()) {
			const s = row.kind === ClaimKind.document ? this.#document(row) : row.kind === ClaimKind.ocr ? this.#ocr(row) : this.#vectors(row);
			if (s) out.push(s);
		}
		return out;
	}

	#document(row: HeldRow): Settlement | null {
		const q = this.#rows(
			'SELECT state, content_rev, extracted_rev, body_state, reason, artifact_state, artifact_rev FROM source_queue WHERE kind = ? AND source_id = ?',
			[QueueKind.message, row.sourceId]
		)[0];
		if (!q) return null;
		const [state, contentRev, extractedRev, body, reason, artifactState, artifactRev] = q as [number, number, number, number, string | null, number, number];
		if (state !== 0 || contentRev !== row.contentRev) return { row, outcome: 'released' };
		if (extractedRev < contentRev) return null;
		if (body === Coverage.locked) return { row, outcome: 'released' };
		if (body !== Coverage.complete) return { row, outcome: 'failed', reason: reasonCode(reason, 'failed') };
		if (artifactState === ArtifactState.localOnly) return { row, outcome: 'failed', reason: 'tooLarge' };
		if (artifactState === ArtifactState.clean && artifactRev > 0) return { row, outcome: 'done' };
		return null;
	}

	#ocr(row: HeldRow): Settlement | null {
		const q = this.#rows('SELECT state, content_rev, extracted_rev, body_state, artifact_state FROM source_queue WHERE kind = ? AND source_id = ?', [
			QueueKind.message,
			row.sourceId
		])[0];
		if (!q) return null;
		const [state, contentRev, extractedRev, body, artifactState] = q as [number, number, number, number, number];
		if (state !== 0 || contentRev !== row.contentRev) return { row, outcome: 'released' };
		if (extractedRev < contentRev) return null;
		if (body !== Coverage.complete) return { row, outcome: 'done' };
		const open = this.#db.selectValue('SELECT 1 FROM attachment_queue WHERE kind = ? AND source_id = ? AND content_rev = ? AND (state = 0 OR ocr_state = 0) LIMIT 1', [
			QueueKind.message,
			row.sourceId,
			row.contentRev
		]);
		if (open === 1) return null;
		if (artifactState === ArtifactState.due || artifactState === ArtifactState.sealing) return null;
		return { row, outcome: 'done' };
	}

	#vectors(row: HeldRow): Settlement | null {
		const q = this.#db.selectValue('SELECT content_rev FROM source_queue WHERE kind = ? AND source_id = ? AND state = 0', [QueueKind.message, row.sourceId]);
		if (q === undefined) return null;
		if (q !== row.contentRev) return { row, outcome: 'released' };
		const r = this.#rows(
			`SELECT c.state, c.reason, u.state, u.rev FROM sources s
				JOIN coverage c ON c.source = s.id AND c.dimension = ?
				LEFT JOIN vector_uploads u ON u.source = s.id
				WHERE s.kind = ? AND s.source_id = ? AND s.content_rev = ?`,
			[Dimension.semantic, SourceKind.message, row.sourceId, row.contentRev]
		)[0];
		if (!r) return null;
		const [state, reason, upload, rev] = r as [number, string | null, number | null, number | null];
		if (state === Coverage.failed) return { row, outcome: 'failed', reason: reasonCode(reason, 'failed') };
		if (state === Coverage.resourceLimited) return { row, outcome: 'failed', reason: reasonCode(reason, 'tooLarge') };
		if (state !== Coverage.complete) return null;
		if (upload === ArtifactState.localOnly) return { row, outcome: 'failed', reason: 'tooLarge' };
		if (upload === ArtifactState.clean && (rev ?? 0) > 0) return { row, outcome: 'done' };
		return null;
	}

	failDocument(sourceId: string, contentRev: number, reason: string): boolean {
		const extracted = this.#db.selectValue(
			'SELECT 1 FROM source_queue WHERE kind = ? AND source_id = ? AND content_rev = ? AND state = 0 AND extracted_rev < content_rev',
			[QueueKind.message, sourceId, contentRev]
		);
		if (extracted !== 1) return false;
		this.#exec(
			`UPDATE source_queue SET extracted_rev = content_rev, body_state = ?, extractor_epoch = ?, reason = ?, artifact_state = ?, next_at = 0
			WHERE kind = ? AND source_id = ? AND content_rev = ?`,
			[Coverage.failed, EXTRACTOR_EPOCH, reason, ArtifactState.clean, QueueKind.message, sourceId, contentRev]
		);
		return true;
	}

	failVectors(sourceId: string, contentRev: number, reason: string): void {
		this.#exec(
			`UPDATE coverage SET state = ?, reason = ? WHERE dimension = ? AND state = ? AND source = (
				SELECT id FROM sources WHERE kind = ? AND source_id = ? AND content_rev = ?)`,
			[Coverage.failed, reason, Dimension.semantic, Coverage.pending, SourceKind.message, sourceId, contentRev]
		);
	}

	fresh(generationId: string, read: (job: string) => string | null): number | null {
		const raw = read(FRESH);
		if (!raw) return null;
		try {
			const v = JSON.parse(raw) as { generationId: string; fresh: number };
			return v.generationId === generationId ? v.fresh : null;
		} catch {
			return null;
		}
	}

	newest(): number {
		return Number(this.#db.selectValue('SELECT coalesce(max(stored_at), 0) FROM source_queue WHERE kind = ?', [QueueKind.message]) ?? 0);
	}
}

export function freshCheckpoint(generationId: string, fresh: number): { job: string; cursor: string } {
	return { job: FRESH, cursor: JSON.stringify({ generationId, fresh }) };
}

function capable(ctx: JobContext): SearchClaimKind[] {
	const kinds: SearchClaimKind[] = ['document'];
	if (ctx.model && ctx.passages && ctx.model.state.state !== 'unavailable') kinds.push('vectors');
	if (ctx.ocr) kinds.push('ocr');
	return kinds;
}

const BATCH: Record<SearchClaimKind, number> = { document: DOCUMENT_BATCH, vectors: VECTOR_BATCH, ocr: OCR_BATCH };
const WORKER: Record<SearchClaimKind, string> = { document: BODY_JOB, vectors: EMBEDDINGS_JOB, ocr: OCR_JOB };

function report(s: Settlement): SearchClaimReport {
	const item = { kind: NAME_OF[s.row.kind], sourceKind: 'message' as const, sourceId: s.row.sourceId, contentRevision: s.row.contentRev };
	if (s.outcome === 'failed') return { ...item, outcome: 'failed', reason: s.reason };
	return s.outcome === 'done' ? { ...item, outcome: 'done' } : { ...item, outcome: 'released' };
}

export const claimsJob: JobFactory = (ctx) => {
	const claims = ctx.claims;
	let attempt = 0;
	let failedAt = 0;
	let claimAt = 0;
	let pause = PAUSE_MIN_MS;
	let session: SyncSession | null = null;

	const wait = (s: SyncSession, f: BridgeFailure): StepOutcome => {
		if (f.code === 'generation' || f.code === 'vault_locked') return 'idle';
		if (f.code === 'retry' || f.code === 'pending') {
			if (!s.offline) {
				s.offline = true;
				ctx.wake(BODY_JOB);
				ctx.wake(EMBEDDINGS_JOB);
			}
		}
		ctx.later(CLAIMS_JOB, backoffDelay(attempt++, retryAfter(f)));
		return 'idle';
	};

	const online = (s: SyncSession): void => {
		attempt = 0;
		if (s.offline) {
			s.offline = false;
			ctx.wake(BODY_JOB);
			ctx.wake(EMBEDDINGS_JOB);
		}
	};

	const syncFailed = async (s: SyncSession): Promise<StepOutcome | null> => {
		let after: string | null = null;
		const documents: { sourceId: string; contentRev: number; reason: string }[] = [];
		const vectors: { sourceId: string; contentRev: number; reason: string }[] = [];
		do {
			const r: BridgeResult<SearchClaimFailurePage> = await ctx.bridge!.call({ op: 'failedClaims', generationId: s.generationId, after });
			if (ctx.sync() !== s) return 'idle';
			if (!r.ok) return wait(s, r.failure);
			for (const f of r.value.items) {
				if (f.sourceKind !== 'message' || f.kind === 'ocr' || !UUID_RE.test(f.sourceId)) continue;
				const row = { sourceId: f.sourceId, contentRev: f.contentRevision, reason: reasonCode(f.reason, 'failed') };
				(f.kind === 'document' ? documents : vectors).push(row);
			}
			after = r.value.next ?? null;
		} while (after);
		failedAt = ctx.now();
		if (documents.length === 0 && vectors.length === 0) return null;
		ctx.writer.atomic(() => {
			for (const d of documents) if (claims.failDocument(d.sourceId, d.contentRev, d.reason)) ctx.writer.setCoverage({ kind: SourceKind.message, sourceId: d.sourceId }, Dimension.body, Coverage.failed);
			for (const v of vectors) claims.failVectors(v.sourceId, v.contentRev, v.reason);
		});
		return null;
	};

	const flush = async (s: SyncSession): Promise<StepOutcome | null> => {
		const settled = claims.settle();
		if (settled.length === 0) return null;
		const reports = (x: Settlement) => x.outcome !== 'done' || x.row.kind === ClaimKind.ocr;
		const done = settled.filter((x) => !reports(x)).map((x) => x.row);
		const reported = settled.filter(reports);
		const byClaim = new Map<string, Settlement[]>();
		for (const x of reported) byClaim.set(x.row.claimId, [...(byClaim.get(x.row.claimId) ?? []), x]);
		for (const [claimId, list] of byClaim) {
			const r = await ctx.bridge!.call({ op: 'release', generationId: s.generationId, claimId, items: list.map(report) });
			if (ctx.sync() !== s) return 'idle';
			if (!r.ok) return wait(s, r.failure);
		}
		ctx.writer.atomic(() => claims.drop([...done, ...reported.map((x) => x.row)]));
		if (settled.some((x) => x.outcome !== 'released')) {
			claimAt = 0;
			pause = PAUSE_MIN_MS;
		} else {
			claimAt = ctx.now() + pause;
			pause = Math.min(pause * 2, PAUSE_MAX_MS);
		}
		return null;
	};

	const renew = async (s: SyncSession): Promise<StepOutcome | null> => {
		const now = ctx.now();
		const due = new Map<string, number>();
		for (const h of claims.held()) if (h.expiresAt - now < RENEW_BEFORE_MS) due.set(h.claimId, h.expiresAt);
		for (const claimId of due.keys()) {
			const r = await ctx.bridge!.call({ op: 'renew', generationId: s.generationId, claimId });
			if (ctx.sync() !== s) return 'idle';
			if (!r.ok) return wait(s, r.failure);
			const at = Date.parse(r.value.expiresAt);
			ctx.writer.atomic(() => {
				if (r.value.renewed === 0 || !Number.isFinite(at)) claims.forget(claimId);
				else claims.extend(claimId, at);
			});
		}
		return null;
	};

	const claim = async (s: SyncSession, kind: SearchClaimKind, limit: number): Promise<StepOutcome | number> => {
		const r = await ctx.bridge!.call({ op: 'claim', generationId: s.generationId, kinds: [kind], limit });
		if (ctx.sync() !== s) return 'idle';
		if (!r.ok) return wait(s, r.failure);
		online(s);
		const at = Date.parse(r.value.expiresAt);
		if (r.value.items.length && Number.isFinite(at)) ctx.writer.atomic(() => claims.hold(r.value.claimId, at, r.value.items));
		return r.value.items.length;
	};

	return {
		name: CLAIMS_JOB,
		class: 'body',
		receive() {
			ctx.wake(CLAIMS_JOB);
		},
		async step() {
			const s = ctx.sync();
			if (!s || !ctx.bridge) return 'idle';
			if (session !== s) {
				session = s;
				failedAt = 0;
				claimAt = 0;
				pause = PAUSE_MIN_MS;
				s.fresh ??= claims.fresh(s.generationId, (job) => ctx.writer.checkpoint(job));
				ctx.writer.atomic(() => claims.clear());
			}
			if (!s.listed || ctx.artifacts.toHydrate(1).length > 0) return 'idle';
			if (s.fresh === null && ctx.progress.phase === 'live') {
				const fresh = claims.newest();
				s.fresh = fresh;
				ctx.writer.setCheckpoint(freshCheckpoint(s.generationId, fresh));
			}
			ctx.writer.atomic(() => claims.expire(ctx.now()));
			for (const run of [flush, renew]) {
				const out = await run(s);
				if (out !== null) return out;
			}
			if (ctx.now() - failedAt >= FAILED_MS) {
				const out = await syncFailed(s);
				if (out !== null) return out;
			}
			if (claims.count() > 0) {
				ctx.later(CLAIMS_JOB, IDLE_MS);
				return 'idle';
			}
			const paused = claimAt - ctx.now();
			if (paused > 0) {
				ctx.later(CLAIMS_JOB, Math.min(paused, IDLE_MS));
				return 'idle';
			}
			let got = 0;
			for (const kind of capable(ctx)) {
				const n = await claim(s, kind, BATCH[kind]);
				if (typeof n !== 'number') return n;
				got = n;
				if (n > 0) {
					ctx.wake(WORKER[kind]);
					break;
				}
			}
			ctx.later(CLAIMS_JOB, IDLE_MS);
			return got > 0 ? 'more' : 'idle';
		}
	};
};
