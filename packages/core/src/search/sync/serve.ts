import { FrameError, fetchMessageBodies, fetchSearchArtifacts, listSearchArtifacts, uploadSearchArtifacts } from '../../api/searchSync';
import { describeSources, getSourceBarrier, listSourceChanges, listSourceSnapshot, type SourceResult } from '../../api/searchSources';
import { getDraft } from '../../api/drafts';
import { ApiCallError } from '../../api/types';
import { BlobChangedError, DecryptionError, decryptPreviewRaw, decryptStoredBody, openStoredBody } from '../../mail/decrypt';
import { AttachmentError, decryptAttachmentFull, fetchAttachmentHeader } from '../../mail/attachments';
import { loadDraftDoc, restoreDraftAttachments } from '../../mail/draft';
import type { BodyRequest, BodyValue, BridgeFailure, BridgeMessage, BridgeReply, BridgeRequest, BridgeResult, BridgeValues } from './protocol';

const EXPIRED = new Set(['source_cursor_expired', 'source_snapshot_expired']);
const GENERATION = new Set(['search_sync_disabled', 'search_generation_changed', 'search_product_epoch_stale', 'search_generation_used']);

export interface BridgeHooks {
	onSyncChanged?: () => void;
}

function attachmentFailure(code: string): BridgeFailure {
	switch (code) {
		case 'no_matching_key':
			return { code: 'locked' };
		case 'locked':
			return { code: 'vault_locked' };
		case 'network':
			return { code: 'retry', retryAfterSeconds: null };
		case 'invalid_ciphertext':
			return { code: 'failed', reason: 'ciphertext' };
		default:
			return { code: 'failed', reason: 'unknown' };
	}
}

export function failureOf(error: unknown): BridgeFailure {
	if (error instanceof BlobChangedError) return { code: 'changed' };
	if (error instanceof AttachmentError) return attachmentFailure(error.code);
	if (error instanceof DecryptionError) {
		switch (error.code) {
			case 'no_matching_key':
				return { code: 'locked' };
			case 'locked':
				return { code: 'vault_locked' };
			case 'invalid_ciphertext':
			case 'profile_violation':
			case 'unsupported':
			case 'trailing_data':
			case 'resource_limit':
			case 'too_many_recipients':
				return { code: 'failed', reason: 'ciphertext' };
			default:
				return { code: 'failed', reason: 'unknown' };
		}
	}
	if (error instanceof ApiCallError) {
		const code = error.envelope?.error?.code;
		if (code && EXPIRED.has(code)) {
			return { code: 'expired', minRetainedSeq: error.envelope?.error?.minRetainedSeq ?? null, committedSeq: error.envelope?.error?.committedSeq ?? null };
		}
		if (code && GENERATION.has(code)) return { code: 'generation' };
		if (error.status === 507 || code === 'search_capacity_exceeded') return { code: 'full' };
		if (error.status === 404) return { code: 'gone' };
		if (error.status === 403 && !error.envelope) return { code: 'retry', retryAfterSeconds: error.retryAfterSeconds };
		if (error.status === 0 || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500) {
			return { code: 'retry', retryAfterSeconds: error.retryAfterSeconds };
		}
		return { code: 'failed', reason: 'unknown' };
	}
	if (error instanceof FrameError) return { code: 'retry', retryAfterSeconds: null };
	if (error instanceof TypeError || (error instanceof DOMException && error.name === 'AbortError')) return { code: 'retry', retryAfterSeconds: null };
	if (error instanceof SyntaxError) return { code: 'failed', reason: 'malformed' };
	return { code: 'failed', reason: 'unknown' };
}

async function storedBodies(accountId: string, requests: BodyRequest[]): Promise<BridgeResult<BodyValue>[]> {
	const fetched = new Map((await fetchMessageBodies(accountId, requests.map((r) => r.messageId))).map((f) => [f.item.id, f]));
	const out: BridgeResult<BodyValue>[] = [];
	for (const { messageId, pointer } of requests) {
		const f = fetched.get(messageId);
		try {
			if (!f || f.item.status === 'gone') out.push({ ok: false, failure: { code: 'gone' } });
			else if (f.item.status === 'deferred') out.push({ ok: false, failure: { code: 'retry', retryAfterSeconds: null } });
			else if (f.item.status === 'single' || !f.bytes) out.push({ ok: true, value: await decryptStoredBody(accountId, pointer) });
			else out.push({ ok: true, value: await openStoredBody(accountId, pointer, f.bytes) });
		} catch (error) {
			out.push({ ok: false, failure: failureOf(error) });
		}
	}
	return out;
}

function source<T>(res: SourceResult<T>): BridgeResult<T> {
	return res.ok ? { ok: true, value: res.value } : { ok: false, failure: { code: 'pending', retryAfterSeconds: res.retryAfterSeconds } };
}

async function perform(accountId: string, r: BridgeRequest): Promise<BridgeResult<BridgeValues[BridgeRequest['op']]>> {
	switch (r.op) {
		case 'barrier':
			return source(await getSourceBarrier(accountId));
		case 'snapshot':
			return source(await listSourceSnapshot(accountId, r.cursor));
		case 'changes':
			return source(await listSourceChanges(accountId, r.afterSeq, r.throughSeq));
		case 'describe':
			return source(await describeSources(accountId, r.items));
		case 'preview':
			return { ok: true, value: await decryptPreviewRaw(accountId, r.data) };
		case 'body': {
			const body = await decryptStoredBody(accountId, r.pointer);
			return { ok: true, value: body };
		}
		case 'bodies':
			return { ok: true, value: await storedBodies(accountId, r.items) };
		case 'draft': {
			const detail = await getDraft(r.draftId, accountId);
			if (detail.body.sha256 !== r.pointer.sha256 || detail.body.sizeBytes !== r.pointer.sizeBytes) return { ok: false, failure: { code: 'changed' } };
			const body = await decryptStoredBody(accountId, r.pointer);
			return { ok: true, value: { storedBytes: body.storedBytes, json: body.mime, updatedAt: detail.updatedAt } };
		}
		case 'attachment': {
			const res = await fetchAttachmentHeader(accountId, r.pointer);
			if (res.ok) {
				const h = res.header;
				return { ok: true, value: { filename: h.filename, contentType: h.contentType, inline: h.disposition === 'inline', size: h.plaintextSize } };
			}
			return { ok: false, failure: attachmentFailure(res.code) };
		}
		case 'attachmentBytes': {
			const dec = await decryptAttachmentFull(accountId, r.pointer);
			return {
				ok: true,
				value: { bytes: new Uint8Array(await dec.blob.arrayBuffer()), filename: dec.header.filename, contentType: dec.header.contentType }
			};
		}
		case 'draftAttachment': {
			const detail = await getDraft(r.draftId, accountId);
			const bundle = detail.attachmentsBundle;
			if (!bundle || bundle.sha256 !== r.bundle.sha256 || bundle.sizeBytes !== r.bundle.sizeBytes) return { ok: false, failure: { code: 'changed' } };
			const doc = await loadDraftDoc(accountId, detail);
			const meta = doc.attachments[r.index];
			if (!meta) return { ok: false, failure: { code: 'changed' } };
			const { file } = (await restoreDraftAttachments(accountId, { ...doc, attachments: [meta] }, bundle))[0];
			return { ok: true, value: { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name, contentType: file.type } };
		}
		case 'artifactList':
			return { ok: true, value: await listSearchArtifacts(accountId, r.generationId, r.afterSeq, r.limit) };
		case 'artifactFetch':
			return { ok: true, value: await fetchSearchArtifacts(accountId, r.generationId, r.keys) };
		case 'artifactUpload':
			return { ok: true, value: await uploadSearchArtifacts(accountId, r.generationId, r.items) };
	}
}

type Payload = { mime?: Uint8Array; json?: Uint8Array; bytes?: Uint8Array | null } | null;

function payloadOf(v: unknown): Uint8Array | null {
	const p = v as Payload;
	return p?.mime ?? p?.json ?? p?.bytes ?? null;
}

function unwrapped(v: unknown): unknown {
	if (!v || typeof v !== 'object' || !('ok' in v)) return v;
	const r = v as BridgeResult<unknown>;
	return r.ok ? r.value : null;
}

function transfers(result: BridgeResult<unknown>): Transferable[] {
	if (!result.ok) return [];
	const values = Array.isArray(result.value) ? (result.value as unknown[]).map(unwrapped) : [result.value];
	const buffers = new Set<ArrayBufferLike>();
	for (const v of values) {
		const bytes = payloadOf(v);
		if (bytes) buffers.add(bytes.buffer);
	}
	return [...buffers] as Transferable[];
}

export function serveBridge(accountId: string, port: MessagePort, hooks: BridgeHooks = {}): () => void {
	let open = true;
	port.onmessage = async (e: MessageEvent<BridgeMessage>) => {
		const { id, ...request } = e.data;
		let result: BridgeResult<unknown>;
		try {
			result = await perform(accountId, request as BridgeRequest);
		} catch (error) {
			result = { ok: false, failure: failureOf(error) };
			if (result.failure.code === 'generation') hooks.onSyncChanged?.();
		}
		if (open) port.postMessage({ id, result } satisfies BridgeReply, transfers(result));
	};
	port.start();
	return () => {
		open = false;
		port.onmessage = null;
		port.close();
	};
}
