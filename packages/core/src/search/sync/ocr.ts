import { OCR_EPOCH, OCR_PACK } from '../extract/epochs';
import type { OcrOutcome, ParseRequest } from '../extract/parse';
import type { JobContext, JobFactory } from '../runtime/host';
import { Coverage, SourceKind } from '../sqlite/types';
import { backoffDelay } from './backoff';
import { CLAIMS_JOB, DESCRIBE_JOB, OCR_JOB, UPLOAD_JOB, attachmentRequest, type AttachmentResult } from './jobs';
import type { OcrRow } from './store';

export { OCR_JOB };

export const OCR_RULES = {
	pages: 50,
	ms: 60_000,
	lowConfidence: 60,
	retries: 2,
	modelWaitMs: 30_000,
	locator: 1_000_000
} as const;

type Step =
	| { settle: Coverage; through?: number }
	| { page: number; text: string; confidence: number; last: boolean; image: boolean }
	| { defer: number }
	| { redescribe: true }
	| { stop: true };

function ocrRequest(row: OcrRow, request: ParseRequest): ParseRequest | null {
	switch (request.kind) {
		case 'file':
			return { kind: 'ocr', bytes: request.bytes, filename: request.filename, mime: request.mime, from: row.from, langs: row.langs };
		case 'part':
			return { kind: 'ocr', bytes: request.bytes, filename: request.filename, mime: request.mime, from: row.from, langs: row.langs, part: request.index };
		default:
			return null;
	}
}

function fromAttachment(r: AttachmentResult, now: number): Step {
	if (r.stop) return { stop: true };
	if (r.redescribe || r.skip) return { redescribe: true };
	if (r.defer) return { defer: now + r.defer.delay };
	return { settle: r.state === Coverage.resourceLimited ? Coverage.partial : Coverage.failed };
}

function fromOutcome(out: OcrOutcome): Step {
	const p = out.page;
	switch (p.state) {
		case 'page':
			return { page: p.page, text: p.text, confidence: p.confidence, last: p.page >= p.pages, image: p.image };
		case 'done':
			return { settle: p.pages > 500 ? Coverage.partial : Coverage.complete, through: Math.min(p.pages, 500) };
		case 'limit':
			return { settle: Coverage.partial };
		default:
			return { settle: Coverage.failed };
	}
}

export const ocrJob: JobFactory = (ctx) => {
	let attempt = 0;
	let backfilled = false;
	return {
		name: OCR_JOB,
		class: 'attachments',
		async step() {
			if (!ctx.ocr || !ctx.bridge) return 'idle';
			if (!backfilled) {
				backfilled = true;
				ctx.writer.atomic(() => ctx.store.ocrBackfill());
			}
			if (ctx.model && ctx.model.fence !== null) {
				ctx.later(OCR_JOB, OCR_RULES.modelWaitMs);
				return 'idle';
			}
			const now = ctx.now();
			const [row] = ctx.store.toOcr(1, now, ctx.share());
			if (!row) {
				const wake = ctx.store.nextOcrWake(now);
				if (wake !== null) ctx.later(OCR_JOB, wake - now);
				return 'idle';
			}
			const key = { kind: row.kind as SourceKind, sourceId: row.sourceId };
			let step: Step;
			let ms = 0;
			if (row.slice >= OCR_RULES.pages || row.ms >= OCR_RULES.ms) step = { settle: Coverage.partial };
			else {
				const request = await attachmentRequest(ctx, row, attempt);
				if (!('kind' in request)) step = fromAttachment(request, ctx.now());
				else {
					const ocr = ocrRequest(row, request);
					if (!ocr) step = { settle: Coverage.failed };
					else {
						const started = ctx.now();
						const r = await ctx.extractor.parse(ocr, { source: `${row.kind}:${row.sourceId}`, revision: row.contentRev });
						ms = ctx.now() - started;
						if (r.ok && r.result.kind === 'ocr') step = fromOutcome(r.result.value);
						else if (r.ok) step = { settle: Coverage.failed };
						else if (r.reason === 'unavailable') step = { defer: ctx.now() + backoffDelay(attempt, null) };
						else if (r.reason === 'limit') step = { settle: Coverage.partial };
						else if (row.ocrAttempts < OCR_RULES.retries) step = { defer: ctx.now() + backoffDelay(row.ocrAttempts, null) };
						else step = { settle: Coverage.failed };
					}
				}
			}
			if ('stop' in step) return 'idle';
			if ('redescribe' in step) {
				ctx.writer.atomic(() => ctx.store.deferOcr(row, ctx.now() + backoffDelay(attempt, null)));
				ctx.wake(DESCRIBE_JOB);
				return 'more';
			}
			if ('defer' in step) {
				attempt++;
				ctx.writer.atomic(() => ctx.store.deferOcr(row, step.defer));
				return 'more';
			}
			attempt = 0;
			const bytes = 'page' in step ? step.text.length : 0;
			const applied = await ctx.batch(OCR_JOB).apply(bytes, () => {
				if ('page' in step) {
					ctx.writer.putOcrText(key, {
						contentRevision: row.contentRev,
						attachmentId: row.attachmentId,
						place: step.image ? 'ocr:image' : `ocr:page:${step.page}`,
						locator: OCR_RULES.locator + step.page,
						text: step.text.trim()
					});
					ctx.store.ocrPage(row, { page: step.page, confidence: step.confidence, ms });
					if (step.last) ctx.store.ocred(row, Coverage.complete, OCR_PACK, OCR_EPOCH, OCR_RULES.lowConfidence);
				} else {
					const through = step.through ?? row.from - 1;
					if (through > 0) ctx.store.ocrPage(row, { page: through, confidence: null, ms });
					ctx.store.ocred(row, step.settle, OCR_PACK, OCR_EPOCH, OCR_RULES.lowConfidence);
				}
				ctx.writer.refreshAttachmentCoverage(key);
			});
			if (!applied.ok) return 'blocked';
			if (!('page' in step) || step.last) {
				ctx.wake(UPLOAD_JOB);
				ctx.wake(CLAIMS_JOB);
			}
			return 'more';
		}
	};
};
