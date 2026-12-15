import type { BindValue, Database } from '@thelemail/sqlite-wasm';
import type { BlobPointer, SearchSourceKind } from '../../api/types';
import { Coverage, Dimension, Field, Role, SourceKind } from '../sqlite/types';
import { ClaimKind, shareFilter, type ShareGate } from '../artifacts/share';

export const QueueKind = { message: 1, draft: 2, scheduled: 3, collection: 4, alias: 5 } as const;
export type QueueKind = (typeof QueueKind)[keyof typeof QueueKind];

export const KIND_NAME: Readonly<Record<QueueKind, SearchSourceKind>> = {
	1: 'message',
	2: 'draft',
	3: 'scheduled',
	4: 'collection',
	5: 'alias'
};

export const QueueState = { live: 0, held: 1, deleted: 2 } as const;

export const ArtifactState = { clean: 0, due: 1, localOnly: 2, sealing: 3 } as const;
export type ArtifactState = (typeof ArtifactState)[keyof typeof ArtifactState];
export type QueueState = (typeof QueueState)[keyof typeof QueueState];

export function isDocumentKind(kind: QueueKind): kind is SourceKind {
	return kind === SourceKind.message || kind === SourceKind.draft || kind === SourceKind.scheduled;
}

export interface ScanTarget {
	attachmentId: string;
	filename: string | null;
	nth: number;
}

export interface OcrScan {
	state: Coverage;
	langs: string | null;
}

export interface OcrScanInfo extends OcrScan {
	available: string[];
}

export interface QueueKey {
	kind: QueueKind;
	sourceId: string;
}

export interface Revisions {
	sourceRev: number;
	contentRev: number;
	metadataRev: number;
	state: QueueState;
}

export type Pointers =
	| { kind: 'message'; body: BlobPointer; attachmentsInBody: boolean; attachments: { id: string; inline: boolean; blob: BlobPointer }[] }
	| { kind: 'draft'; body: BlobPointer; bundle?: BlobPointer | null }
	| { kind: 'scheduled'; senderCopyMessageId: string | null };

export interface QueueRow extends QueueKey, Revisions {
	describedRev: number;
	extractedRev: number;
	bodyState: Coverage;
	attempts: number;
	storedAt: number;
	pointers: Pointers | null;
}

export interface CoverageCount {
	dimension: Dimension;
	state: Coverage;
	count: number;
}

export const MAX_FAILURES = 3;

export const ORPHANS = ['unqueued', 'gone', 'held', 'revision', 'unextracted', 'rows'] as const;
export type Orphan = (typeof ORPHANS)[number];

export interface OrphanSource extends QueueKey {
	orphan: Orphan;
}

export interface QueueCounts {
	total: number;
	undescribed: number;
	held: number;
	waiting: number;
	bodies: Partial<Record<Coverage, number>>;
	attachments: Partial<Record<Coverage, number>>;
	orphans: Partial<Record<Orphan, number>>;
	repaired: Partial<Record<Orphan, number>>;
}

export interface AttachmentRow extends QueueKey {
	attachmentId: string;
	contentRev: number;
	filename: string;
	mime: string;
	state: Coverage;
	attempts: number;
}

const ATTACHMENT_ROW = 'q.kind, q.source_id, q.attachment_id, q.content_rev, q.filename, q.mime, q.state, q.attempts';
const CURRENT_ATTACHMENT = 'sq.kind = q.kind AND sq.source_id = q.source_id AND sq.state = 0 AND sq.content_rev = q.content_rev AND sq.extracted_rev >= q.content_rev';
const RETRYABLE_ATTACHMENT = [Coverage.failed, Coverage.timeout, Coverage.resourceLimited];

export interface OcrRow extends AttachmentRow {
	from: number;
	langs: string | null;
	ocrAttempts: number;
	slice: number;
	ms: number;
}

export interface OcrSettled {
	state: Coverage;
	epoch: number;
	pack: string;
	confidence: number;
	low: boolean;
	from: number;
	to: number;
}

export interface OcrProgress {
	page: number;
	confidence: number | null;
	ms: number;
}

const OCR_ROW = `${ATTACHMENT_ROW}, q.ocr_from, q.ocr_to, q.ocr_langs, q.ocr_attempts, q.ocr_slice, q.ocr_ms`;
const OCR_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/pjpeg', 'image/webp', 'image/bmp', 'image/x-ms-bmp', 'image/gif'];
const OCR_IMAGE_EXT = ['png', 'jpg', 'jpeg', 'jpe', 'webp', 'bmp', 'dib', 'gif'];

function ocrRow(r: unknown[]): OcrRow {
	const to = r[9] as number;
	return { ...attachmentRow(r), from: to > 0 ? to + 1 : 1, langs: r[10] as string | null, ocrAttempts: r[11] as number, slice: r[12] as number, ms: r[13] as number };
}

function ext(column: string, list: readonly string[]): string {
	return list.map((e) => `lower(${column}) LIKE '%.${e}'`).join(' OR ');
}

function attachmentRow(r: unknown[]): AttachmentRow {
	return {
		kind: r[0] as QueueKind,
		sourceId: r[1] as string,
		attachmentId: r[2] as string,
		contentRev: r[3] as number,
		filename: r[4] as string,
		mime: r[5] as string,
		state: r[6] as Coverage,
		attempts: r[7] as number
	};
}

const ROW = 'kind, source_id, source_rev, content_rev, metadata_rev, state, described_rev, extracted_rev, body_state, attempts, stored_at, pointers';

function row(r: unknown[]): QueueRow {
	return {
		kind: r[0] as QueueKind,
		sourceId: r[1] as string,
		sourceRev: r[2] as number,
		contentRev: r[3] as number,
		metadataRev: r[4] as number,
		state: r[5] as QueueState,
		describedRev: r[6] as number,
		extractedRev: r[7] as number,
		bodyState: r[8] as Coverage,
		attempts: r[9] as number,
		storedAt: r[10] as number,
		pointers: r[11] ? (JSON.parse(r[11] as string) as Pointers) : null
	};
}

export class SyncStore {
	#db: Database;

	constructor(db: Database) {
		this.#db = db;
	}

	#exec(sql: string, bind: BindValue[]): void {
		this.#db.exec({ sql, bind });
	}

	#rows(sql: string, bind: BindValue[]): unknown[][] {
		return this.#db.selectArrays(sql, bind) as unknown[][];
	}

	merge(key: QueueKey, rev: Revisions, seen = 0): boolean {
		const before = this.get(key);
		if (before?.state === QueueState.deleted) return false;
		if (before && rev.sourceRev <= before.sourceRev) {
			if (seen > 0) this.#exec('UPDATE source_queue SET seen = max(seen, ?) WHERE kind = ? AND source_id = ?', [seen, key.kind, key.sourceId]);
			return false;
		}
		this.#exec(
			`INSERT INTO source_queue (kind, source_id, source_rev, content_rev, metadata_rev, state, seen)
				VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (kind, source_id) DO UPDATE SET
				source_rev = excluded.source_rev,
				content_rev = max(content_rev, excluded.content_rev),
				metadata_rev = max(metadata_rev, excluded.metadata_rev),
				state = excluded.state,
				seen = max(seen, excluded.seen),
				artifact_rev = CASE WHEN excluded.content_rev > content_rev THEN 0 ELSE artifact_rev END,
				artifact_state = CASE WHEN excluded.content_rev > content_rev THEN 0 ELSE artifact_state END,
				next_at = 0,
				attempts = 0`,
			[key.kind, key.sourceId, rev.sourceRev, rev.contentRev, rev.metadataRev, rev.state, seen]
		);
		return true;
	}

	get(key: QueueKey): QueueRow | null {
		const rows = this.#rows(`SELECT ${ROW} FROM source_queue WHERE kind = ? AND source_id = ?`, [key.kind, key.sourceId]);
		return rows.length ? row(rows[0]) : null;
	}

	toDescribe(limit: number, now: number): QueueRow[] {
		return this.#rows(
			`SELECT ${ROW} FROM source_queue WHERE state != 2 AND described_rev < source_rev AND next_at <= ?
				ORDER BY stored_at = 0 DESC, stored_at DESC, kind, source_id LIMIT ?`,
			[now, limit]
		).map(row);
	}

	toExtract(limit: number, now: number, gate: ShareGate | null = null): QueueRow[] {
		const share = shareFilter('source_queue', gate, ClaimKind.document);
		return this.#rows(
			`SELECT ${ROW} FROM source_queue WHERE state = 0 AND kind <= 3 AND described_rev >= content_rev AND extracted_rev < content_rev AND next_at <= ?
				AND NOT EXISTS (SELECT 1 FROM artifact_index a WHERE a.kind = source_queue.kind AND a.source_id = source_queue.source_id AND a.content_rev = source_queue.content_rev AND a.state = 0)${share.sql}
				ORDER BY stored_at DESC, kind, source_id LIMIT ?`,
			[now, ...share.bind, limit]
		).map(row);
	}

	nextWake(now: number): number | null {
		const at = this.#db.selectValue(
			`SELECT min(next_at) FROM source_queue WHERE next_at > ? AND state != 2
				AND (described_rev < source_rev OR (state = 0 AND kind <= 3 AND extracted_rev < content_rev))`,
			[now]
		);
		return typeof at === 'number' ? at : null;
	}

	described(key: QueueKey, rev: Revisions, storedAt: number, pointers: Pointers | null): void {
		this.#exec(
			`UPDATE source_queue SET
				source_rev = max(source_rev, ?), content_rev = max(content_rev, ?), metadata_rev = max(metadata_rev, ?),
				state = CASE WHEN ? >= source_rev THEN ? ELSE state END,
				described_rev = max(described_rev, ?), stored_at = ?, pointers = ?, next_at = 0, attempts = 0
			WHERE kind = ? AND source_id = ? AND state != 2`,
			[rev.sourceRev, rev.contentRev, rev.metadataRev, rev.sourceRev, rev.state, rev.sourceRev, storedAt, pointers ? JSON.stringify(pointers) : null, key.kind, key.sourceId]
		);
	}

	extracted(key: QueueKey, contentRev: number, state: Coverage, epoch: number, reason: string | null): void {
		this.#exec(
			`UPDATE source_queue SET extracted_rev = ?, body_state = ?, extractor_epoch = ?, reason = ?, attempts = 0, failures = 0, next_at = 0,
				artifact_state = CASE WHEN kind = ? AND ? = ? THEN ? ELSE ? END
			WHERE kind = ? AND source_id = ? AND content_rev = ? AND state != 2`,
			[contentRev, state, epoch, reason, QueueKind.message, state, Coverage.complete, ArtifactState.due, ArtifactState.clean, key.kind, key.sourceId, contentRev]
		);
	}

	defer(key: QueueKey, until: number, reason: string): void {
		this.#exec('UPDATE source_queue SET next_at = ?, attempts = attempts + 1, reason = ? WHERE kind = ? AND source_id = ?', [
			until,
			reason,
			key.kind,
			key.sourceId
		]);
	}

	strike(key: QueueKey, contentRev: number, reason: string): number {
		this.#exec('UPDATE source_queue SET failures = failures + 1, reason = ? WHERE kind = ? AND source_id = ? AND content_rev = ?', [reason, key.kind, key.sourceId, contentRev]);
		return Number(
			this.#db.selectValue('SELECT failures FROM source_queue WHERE kind = ? AND source_id = ? AND content_rev = ?', [key.kind, key.sourceId, contentRev]) ?? MAX_FAILURES
		);
	}

	attempts(key: QueueKey): number {
		return Number(this.#db.selectValue('SELECT attempts FROM source_queue WHERE kind = ? AND source_id = ?', [key.kind, key.sourceId]) ?? 0);
	}

	tombstone(key: QueueKey, sourceRev: number): void {
		this.#exec(
			`INSERT INTO source_queue (kind, source_id, source_rev, content_rev, metadata_rev, state, body_state)
				VALUES (?, ?, ?, 0, ?, 2, ?)
			ON CONFLICT (kind, source_id) DO UPDATE SET state = 2, source_rev = max(source_rev, excluded.source_rev), body_state = excluded.body_state, pointers = NULL`,
			[key.kind, key.sourceId, sourceRev, sourceRev, Coverage.deleted]
		);
		this.#exec('DELETE FROM attachment_queue WHERE kind = ? AND source_id = ?', [key.kind, key.sourceId]);
		this.#exec('DELETE FROM artifact_index WHERE kind = ? AND source_id = ?', [key.kind, key.sourceId]);
		if (key.kind === QueueKind.collection) this.#exec('DELETE FROM source_collections WHERE collection_id = ?', [key.sourceId]);
		if (key.kind === QueueKind.alias) this.#exec('DELETE FROM source_aliases WHERE alias_id = ?', [key.sourceId]);
	}

	unseen(epoch: number, throughSeq: number): QueueKey[] {
		return this.#rows('SELECT kind, source_id FROM source_queue WHERE state != 2 AND seen < ? AND source_rev <= ?', [epoch, throughSeq]).map((r) => ({
			kind: r[0] as QueueKind,
			sourceId: r[1] as string
		}));
	}

	invalidateOne(key: QueueKey): void {
		this.#exec('UPDATE source_queue SET described_rev = 0, next_at = 0 WHERE kind = ? AND source_id = ? AND state != 2', [key.kind, key.sourceId]);
	}

	invalidate(kind: QueueKind): void {
		this.#exec('UPDATE source_queue SET described_rev = 0, next_at = 0 WHERE kind = ? AND state != 2', [kind]);
	}

	retryLocked(): number {
		this.#exec('UPDATE attachment_queue SET state = 0, next_at = 0, attempts = 0, failures = 0 WHERE state = ?', [Coverage.locked]);
		this.#exec('UPDATE source_queue SET extracted_rev = 0, next_at = 0, attempts = 0, failures = 0 WHERE state = 0 AND body_state = ?', [Coverage.locked]);
		this.#exec(
			`UPDATE source_queue SET described_rev = 0, next_at = 0 WHERE state = 0 AND kind <= 3 AND EXISTS (
				SELECT 1 FROM sources s JOIN coverage c ON c.source = s.id
				WHERE s.kind = source_queue.kind AND s.source_id = source_queue.source_id AND c.dimension = ? AND c.state = ?)`,
			[Dimension.metadata, Coverage.locked]
		);
		return this.#db.changes() as number;
	}

	retryFailed(): void {
		this.#exec('UPDATE source_queue SET extracted_rev = 0, next_at = 0, attempts = 0, failures = 0 WHERE state = 0 AND kind <= 3 AND body_state IN (?, ?, ?)', [
			Coverage.failed,
			Coverage.resourceLimited,
			Coverage.timeout
		]);
		this.#exec(`UPDATE attachment_queue SET state = 0, next_at = 0, attempts = 0, failures = 0 WHERE state IN (${RETRYABLE_ATTACHMENT.map(() => '?').join(', ')}) OR (state = 0 AND next_at > 0)`, [
			...RETRYABLE_ATTACHMENT
		]);
		this.#exec('UPDATE source_queue SET described_rev = 0, next_at = 0, attempts = 0, failures = 0 WHERE state != 2 AND (next_at > 0 OR failures > 0)', []);
	}

	retryEpoch(epoch: number): void {
		this.#exec('UPDATE source_queue SET extracted_rev = 0, next_at = 0, failures = 0 WHERE state = 0 AND kind <= 3 AND extractor_epoch < ? AND body_state IN (?, ?, ?)', [
			epoch,
			Coverage.failed,
			Coverage.resourceLimited,
			Coverage.timeout
		]);
	}

	queueAttachments(key: QueueKey, contentRev: number, attachments: readonly { attachmentId: string; filename: string; mime: string }[]): void {
		this.#exec('DELETE FROM attachment_queue WHERE kind = ? AND source_id = ? AND content_rev != ?', [key.kind, key.sourceId, contentRev]);
		const keep = attachments.map((a) => a.attachmentId);
		this.#exec(
			`DELETE FROM attachment_queue WHERE kind = ? AND source_id = ? AND attachment_id NOT IN (${keep.map(() => '?').join(', ') || "''"})`,
			[key.kind, key.sourceId, ...keep]
		);
		for (const a of attachments) {
			this.#exec(
				`INSERT INTO attachment_queue (kind, source_id, attachment_id, content_rev, filename, mime) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT (kind, source_id, attachment_id) DO UPDATE SET filename = excluded.filename, mime = excluded.mime`,
				[key.kind, key.sourceId, a.attachmentId, contentRev, a.filename, a.mime]
			);
		}
	}

	toAttach(limit: number, now: number): AttachmentRow[] {
		return this.#rows(
			`SELECT ${ATTACHMENT_ROW} FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT}
				WHERE q.state = 0 AND q.next_at <= ? ORDER BY sq.stored_at DESC, q.kind, q.source_id, q.attachment_id LIMIT ?`,
			[now, limit]
		).map(attachmentRow);
	}

	attached(row: AttachmentRow, state: Coverage, epoch: number, reason: string | null): void {
		this.#exec(
			`UPDATE attachment_queue SET state = ?, epoch = ?, reason = ?, attempts = 0, failures = 0, next_at = 0
			WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?`,
			[state, epoch, reason, row.kind, row.sourceId, row.attachmentId, row.contentRev]
		);
		this.#exec(
			`UPDATE source_queue SET artifact_state = ? WHERE kind = ? AND source_id = ? AND content_rev = ? AND kind = ? AND state = 0
				AND extracted_rev = content_rev AND body_state = ? AND artifact_state IN (?, ?)`,
			[ArtifactState.due, row.kind, row.sourceId, row.contentRev, QueueKind.message, Coverage.complete, ArtifactState.clean, ArtifactState.sealing]
		);
	}

	ocrCandidate(row: AttachmentRow): void {
		this.#exec('UPDATE attachment_queue SET ocr_state = 0, ocr_next_at = 0 WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ? AND ocr_state IS NULL', [
			row.kind,
			row.sourceId,
			row.attachmentId,
			row.contentRev
		]);
	}

	ocrBackfill(): void {
		this.#exec(
			`UPDATE attachment_queue SET ocr_state = 0, ocr_next_at = 0 WHERE ocr_state IS NULL AND (
				(state = ? AND (lower(mime) IN (${OCR_IMAGE_MIME.map(() => '?').join(', ')}) OR ${ext('filename', OCR_IMAGE_EXT)}))
				OR (state IN (?, ?) AND (lower(mime) = 'application/pdf' OR ${ext('filename', ['pdf'])})
					AND NOT EXISTS (SELECT 1 FROM parts p JOIN sources s ON s.id = p.source
						WHERE s.kind = attachment_queue.kind AND s.source_id = attachment_queue.source_id AND p.field = ? AND p.attachment_id = attachment_queue.attachment_id)))`,
			[Coverage.unsupported, ...OCR_IMAGE_MIME, Coverage.complete, Coverage.partial, Field.attachmentText]
		);
	}

	toOcr(limit: number, now: number, gate: ShareGate | null = null): OcrRow[] {
		const claimed = gate
			? ` AND (q.kind != ${QueueKind.message} OR q.ocr_local = 1 OR sq.artifact_state = ${ArtifactState.localOnly}
				OR EXISTS (SELECT 1 FROM held_claims h WHERE h.kind = ${ClaimKind.ocr} AND h.source_id = q.source_id AND h.content_rev = q.content_rev))`
			: '';
		return this.#rows(
			`SELECT ${OCR_ROW} FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT}
				WHERE q.ocr_state = 0 AND q.state != 0 AND q.ocr_next_at <= ?${claimed} ORDER BY sq.stored_at DESC, q.kind, q.source_id, q.attachment_id LIMIT ?`,
			[now, limit]
		).map(ocrRow);
	}

	nextOcrWake(now: number): number | null {
		const at = this.#db.selectValue(`SELECT min(q.ocr_next_at) FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT} WHERE q.ocr_state = 0 AND q.ocr_next_at > ?`, [now]);
		return typeof at === 'number' ? at : null;
	}

	ocrPage(row: AttachmentRow, p: OcrProgress): void {
		this.#exec(
			`UPDATE attachment_queue SET
				ocr_from = 1, ocr_to = max(ocr_to, ?),
				ocr_confidence = CASE WHEN ? IS NULL THEN ocr_confidence ELSE (ocr_confidence * ocr_pages + ?) / (ocr_pages + 1) END,
				ocr_pages = ocr_pages + CASE WHEN ? IS NULL THEN 0 ELSE 1 END,
				ocr_slice = ocr_slice + CASE WHEN ? IS NULL THEN 0 ELSE 1 END, ocr_ms = ocr_ms + ?, ocr_attempts = 0, ocr_next_at = 0
			WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ? AND ocr_state = 0`,
			[p.page, p.confidence, p.confidence, p.confidence, p.confidence, Math.max(0, Math.round(p.ms)), row.kind, row.sourceId, row.attachmentId, row.contentRev]
		);
	}

	ocred(row: AttachmentRow, state: Coverage, pack: string, epoch: number, lowBelow: number): void {
		this.#exec(
			`UPDATE attachment_queue SET ocr_state = ?, ocr_epoch = ?, ocr_pack = ?, ocr_low = CASE WHEN ocr_pages > 0 AND ocr_confidence < ? THEN 1 ELSE 0 END,
				ocr_from = CASE WHEN ocr_to > 0 THEN ocr_from ELSE 1 END, ocr_to = max(ocr_to, 1), ocr_attempts = 0, ocr_next_at = 0, ocr_local = 0
			WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ? AND ocr_state = 0`,
			[state, epoch, pack, lowBelow, row.kind, row.sourceId, row.attachmentId, row.contentRev]
		);
		this.#exec(
			`UPDATE source_queue SET artifact_state = ? WHERE kind = ? AND source_id = ? AND content_rev = ? AND kind = ? AND state = 0
				AND extracted_rev = content_rev AND body_state = ? AND artifact_state IN (?, ?)`,
			[ArtifactState.due, row.kind, row.sourceId, row.contentRev, QueueKind.message, Coverage.complete, ArtifactState.clean, ArtifactState.sealing]
		);
	}

	adoptOcr(row: AttachmentRow, out: OcrSettled): void {
		this.#exec(
			`UPDATE attachment_queue SET ocr_state = ?, ocr_epoch = ?, ocr_pack = ?, ocr_confidence = ?, ocr_low = ?, ocr_from = ?, ocr_to = ?, ocr_attempts = 0, ocr_next_at = 0
			WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?`,
			[out.state, out.epoch, out.pack, out.confidence, out.low ? 1 : 0, out.from, out.to, row.kind, row.sourceId, row.attachmentId, row.contentRev]
		);
	}

	deferOcr(row: AttachmentRow, until: number): void {
		this.#exec('UPDATE attachment_queue SET ocr_next_at = ?, ocr_attempts = ocr_attempts + 1 WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?', [
			until,
			row.kind,
			row.sourceId,
			row.attachmentId,
			row.contentRev
		]);
	}

	continueOcr(): number {
		this.#exec('UPDATE attachment_queue SET ocr_state = 0, ocr_next_at = 0, ocr_attempts = 0, ocr_slice = 0, ocr_ms = 0, ocr_local = 1 WHERE ocr_state = ?', [Coverage.partial]);
		return this.#db.changes() as number;
	}

	ocrTarget(key: QueueKey, target: ScanTarget): string | null {
		const exact = this.#db.selectValue('SELECT attachment_id FROM attachment_queue WHERE kind = ? AND source_id = ? AND attachment_id = ?', [
			key.kind,
			key.sourceId,
			target.attachmentId
		]) as string | undefined;
		if (exact !== undefined) return exact;
		if (!target.filename) return null;
		const named = this.#db.selectValue(
			`SELECT q.attachment_id FROM attachment_queue q JOIN source_queue s ON s.kind = q.kind AND s.source_id = q.source_id AND s.content_rev = q.content_rev
			WHERE q.kind = ? AND q.source_id = ? AND q.attachment_id LIKE 'mime:%' AND q.filename = ?
			ORDER BY CAST(substr(q.attachment_id, 6) AS INTEGER) LIMIT 1 OFFSET ?`,
			[key.kind, key.sourceId, target.filename, target.nth]
		) as string | undefined;
		return named ?? null;
	}

	narrowOcr(key: QueueKey, target: ScanTarget, langs: string | null): boolean {
		const attachmentId = this.ocrTarget(key, target);
		if (attachmentId === null) return false;
		this.#exec(
			`UPDATE attachment_queue SET ocr_langs = ?, ocr_state = 0, ocr_from = 0, ocr_to = 0, ocr_pages = 0, ocr_confidence = 0, ocr_slice = 0, ocr_ms = 0, ocr_next_at = 0, ocr_attempts = 0, ocr_local = 1
			WHERE kind = ? AND source_id = ? AND attachment_id = ? AND ocr_state IS NOT NULL AND content_rev = (SELECT content_rev FROM source_queue WHERE kind = ? AND source_id = ?)`,
			[langs, key.kind, key.sourceId, attachmentId, key.kind, key.sourceId]
		);
		return (this.#db.changes() as number) > 0;
	}

	ocrScan(key: QueueKey, target: ScanTarget): OcrScan | null {
		const attachmentId = this.ocrTarget(key, target);
		if (attachmentId === null) return null;
		const row = this.#db.selectArray(
			`SELECT q.ocr_state, q.ocr_langs FROM attachment_queue q JOIN source_queue s ON s.kind = q.kind AND s.source_id = q.source_id AND s.content_rev = q.content_rev
			WHERE q.kind = ? AND q.source_id = ? AND q.attachment_id = ? AND q.ocr_state IS NOT NULL`,
			[key.kind, key.sourceId, attachmentId]
		) as [number, string | null] | undefined;
		return row ? { state: row[0] as Coverage, langs: row[1] } : null;
	}

	ocrPartial(): number {
		return Number(this.#db.selectValue('SELECT count(*) FROM attachment_queue WHERE ocr_state = ?', [Coverage.partial]) ?? 0);
	}

	deferAttachment(row: AttachmentRow, until: number, reason: string): void {
		this.#exec('UPDATE attachment_queue SET next_at = ?, attempts = attempts + 1, reason = ? WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?', [
			until,
			reason,
			row.kind,
			row.sourceId,
			row.attachmentId,
			row.contentRev
		]);
	}

	strikeAttachment(row: AttachmentRow, reason: string): number {
		const bind = [row.kind, row.sourceId, row.attachmentId, row.contentRev];
		this.#exec('UPDATE attachment_queue SET failures = failures + 1, reason = ? WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?', [reason, ...bind]);
		return Number(this.#db.selectValue('SELECT failures FROM attachment_queue WHERE kind = ? AND source_id = ? AND attachment_id = ? AND content_rev = ?', bind) ?? MAX_FAILURES);
	}

	orphans(limit: number): OrphanSource[] {
		return this.#rows(
			`SELECT s.kind, s.source_id, CASE
					WHEN sq.kind IS NULL THEN 'unqueued'
					WHEN sq.state = 2 THEN 'gone'
					WHEN sq.state != 0 THEN 'held'
					WHEN sq.content_rev != s.content_rev THEN 'revision'
					WHEN sq.extracted_rev < sq.content_rev THEN 'unextracted'
					ELSE 'rows' END
				FROM coverage c
				JOIN sources s ON s.id = c.source
				LEFT JOIN source_queue sq ON sq.kind = s.kind AND sq.source_id = s.source_id
				WHERE c.dimension = ? AND c.state IN (?, ?)
				AND NOT EXISTS (SELECT 1 FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT} WHERE q.kind = s.kind AND q.source_id = s.source_id AND q.state = 0)
				LIMIT ?`,
			[Dimension.attachmentText, Coverage.pending, Coverage.processing, limit]
		).map((r) => ({ kind: r[0] as QueueKind, sourceId: r[1] as string, orphan: r[2] as Orphan }));
	}

	requeue(key: QueueKey): void {
		this.#exec('UPDATE source_queue SET extracted_rev = 0, next_at = 0, attempts = 0 WHERE kind = ? AND source_id = ? AND state = 0', [key.kind, key.sourceId]);
	}

	repaired(orphan: Orphan): void {
		this.#exec('INSERT INTO meta (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1', [`orphan_${orphan}`]);
	}

	nextAttachmentWake(now: number): number | null {
		const at = this.#db.selectValue(`SELECT min(q.next_at) FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT} WHERE q.state = 0 AND q.next_at > ?`, [now]);
		return typeof at === 'number' ? at : null;
	}

	retryAttachmentEpoch(epoch: number): void {
		this.#exec('UPDATE attachment_queue SET state = 0, next_at = 0, attempts = 0 WHERE state NOT IN (0, ?) AND epoch < ?', [Coverage.complete, epoch]);
	}

	putCollection(id: string, c: { kind: string; parentId?: string; position: number; rev: number; sealedMeta: string; metaKeyFingerprint: string; metaSchemaVersion: number }): void {
		this.#exec(
			`INSERT OR REPLACE INTO source_collections (collection_id, kind, parent_id, position, rev, sealed_meta, meta_key_fingerprint, meta_schema_version)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			[id, c.kind, c.parentId ?? null, c.position, c.rev, c.sealedMeta, c.metaKeyFingerprint, c.metaSchemaVersion]
		);
	}

	putAlias(id: string, relation: string, keyEpoch: number, grants: unknown): boolean {
		const before = this.#rows('SELECT relation, key_epoch, grants FROM source_aliases WHERE alias_id = ?', [id])[0];
		const encoded = JSON.stringify(grants);
		this.#exec('INSERT OR REPLACE INTO source_aliases (alias_id, relation, key_epoch, grants) VALUES (?, ?, ?, ?)', [id, relation, keyEpoch, encoded]);
		return !before || before[0] !== relation || before[1] !== keyEpoch || before[2] !== encoded;
	}

	deliveredTo(kind: SourceKind, sourceId: string): { name: string; address: string }[] {
		return this.#rows(
			`SELECT p.name, p.address FROM participants p JOIN sources s ON s.id = p.source WHERE s.kind = ? AND s.source_id = ? AND p.role = ?`,
			[kind, sourceId, Role.deliveredTo]
		).map((r) => ({ name: r[0] as string, address: r[1] as string }));
	}

	counts(): QueueCounts {
		const [total, undescribed, held, waiting] = this.#rows(
			`SELECT
				count(*) FILTER (WHERE kind <= 3 AND state != 2),
				count(*) FILTER (WHERE state != 2 AND described_rev < source_rev),
				count(*) FILTER (WHERE kind <= 3 AND state = 1),
				count(*) FILTER (WHERE state != 2 AND next_at > 0)
			FROM source_queue`,
			[]
		)[0] as number[];
		const bodies: Partial<Record<Coverage, number>> = {};
		for (const r of this.#rows(
			`SELECT CASE WHEN extracted_rev < content_rev THEN ? ELSE body_state END AS st, count(*) FROM source_queue
				WHERE kind <= 3 AND state = 0 GROUP BY st`,
			[Coverage.pending]
		)) {
			bodies[r[0] as Coverage] = r[1] as number;
		}
		const attachments: Partial<Record<Coverage, number>> = {};
		for (const r of this.#rows(`SELECT q.state, count(*) FROM attachment_queue q JOIN source_queue sq ON ${CURRENT_ATTACHMENT} GROUP BY q.state`, [])) {
			attachments[r[0] as Coverage] = r[1] as number;
		}
		const orphans: Partial<Record<Orphan, number>> = {};
		for (const o of this.orphans(-1)) orphans[o.orphan] = (orphans[o.orphan] ?? 0) + 1;
		const repaired: Partial<Record<Orphan, number>> = {};
		for (const r of this.#rows(`SELECT key, value FROM meta WHERE key IN (${ORPHANS.map(() => '?').join(', ')})`, ORPHANS.map((o) => `orphan_${o}`))) {
			repaired[(r[0] as string).slice('orphan_'.length) as Orphan] = r[1] as number;
		}
		return { total, undescribed, held, waiting, bodies, attachments, orphans, repaired };
	}

	coverage(): CoverageCount[] {
		return this.#rows('SELECT dimension, state, count(*) FROM coverage GROUP BY dimension, state ORDER BY dimension, state', []).map((r) => ({
			dimension: r[0] as Dimension,
			state: r[1] as Coverage,
			count: r[2] as number
		}));
	}
}
