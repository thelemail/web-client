import type { ParseRequest, ParseResult } from '$core/search/extract/parse';
import type { ParseFailure } from '$core/search/parser/protocol';
import type { FromWorker, ToWorker } from './messages';

export const SLICE_MS = 10_000;
export const JOB_MS = 120_000;
export const OCR_PAGE_MS = 15_000;
export const OCR_BATCH = 8;
const RECYCLE_JOBS = 20;
const RECYCLE_BYTES = 64 * 1024 * 1024;
const OCR_ASSET = /^(?:ocr|tessdata)\//;

export type PoolResult = { ok: true; result: ParseResult } | { ok: false; reason: ParseFailure };

interface Task {
	request: ParseRequest;
	resolve: (r: PoolResult) => void;
}

interface Slot {
	worker: Worker | null;
	jobs: number;
	bytes: number;
	busy: boolean;
	ocr: number;
	ocrReady: boolean;
	running: 'ocr' | 'text' | null;
	cancel: (() => void) | null;
}

export interface PoolOptions {
	spawn(): Worker;
	assets: ReadonlyMap<string, Uint8Array>;
	size: number;
	sliceMs?: number;
	jobMs?: number;
	ocrPageMs?: number;
}

export function poolSize(): number {
	const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 1 : 1;
	const memory = typeof navigator !== 'undefined' ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4) : 4;
	return cores >= 8 && memory >= 8 ? 2 : 1;
}

export class Pool {
	#options: PoolOptions;
	#slots: Slot[];
	#queue: Task[] = [];
	#assets = new Map<string, Uint8Array>();
	#ocrAssets = new Map<string, Uint8Array>();
	#next = 0;
	#closed = false;

	constructor(options: PoolOptions) {
		this.#options = options;
		this.#slots = Array.from({ length: Math.max(1, options.size) }, () => ({ worker: null, jobs: 0, bytes: 0, busy: false, ocr: 0, ocrReady: false, running: null, cancel: null }));
		for (const [id, bytes] of options.assets) (OCR_ASSET.test(id) ? this.#ocrAssets : this.#assets).set(id, bytes);
	}

	run(request: ParseRequest): Promise<PoolResult> {
		if (this.#closed || (request.kind === 'ocr' && this.#ocrAssets.size === 0)) return Promise.resolve({ ok: false, reason: 'unavailable' });
		return new Promise((resolve) => {
			this.#queue.push({ request, resolve });
			this.#drain();
		});
	}

	close(): void {
		this.#closed = true;
		for (const slot of this.#slots) {
			slot.cancel?.();
			this.#retire(slot);
		}
		for (const task of this.#queue.splice(0)) task.resolve({ ok: false, reason: 'unavailable' });
	}

	#drain(): void {
		for (const slot of this.#slots) {
			if (slot.busy) continue;
			const ocrBusy = this.#slots.some((s) => s.running === 'ocr');
			const index = this.#queue.findIndex((t) => t.request.kind !== 'ocr' || !ocrBusy);
			if (index < 0) return;
			const [task] = this.#queue.splice(index, 1);
			this.#start(slot, task);
		}
	}

	#worker(slot: Slot): Worker {
		if (slot.worker) return slot.worker;
		const worker = this.#options.spawn();
		const init: ToWorker = { type: 'init', assets: [...this.#assets].map(([k, v]) => [k, v.slice()]) };
		worker.postMessage(init);
		slot.worker = worker;
		slot.jobs = 0;
		slot.bytes = 0;
		slot.ocr = 0;
		slot.ocrReady = false;
		return worker;
	}

	#retire(slot: Slot): void {
		slot.worker?.terminate();
		slot.worker = null;
	}

	#start(slot: Slot, task: Task): void {
		const ocr = task.request.kind === 'ocr';
		if (!ocr && slot.ocr > 0 && slot.worker) {
			slot.worker.postMessage({ type: 'reset' } satisfies ToWorker);
			slot.ocr = 0;
		}
		slot.busy = true;
		slot.running = ocr ? 'ocr' : 'text';
		const worker = this.#worker(slot);
		if (ocr && !slot.ocrReady) {
			const assets = [...this.#ocrAssets].map(([k, v]): [string, Uint8Array] => [k, v.slice()]);
			worker.postMessage({ type: 'ocr', assets } satisfies ToWorker, assets.map(([, v]) => v.buffer));
			slot.ocrReady = true;
		}
		const id = this.#next++;
		const size = task.request.bytes.byteLength;
		const sliceMs = ocr ? (this.#options.ocrPageMs ?? OCR_PAGE_MS) : (this.#options.sliceMs ?? SLICE_MS);
		let slice: ReturnType<typeof setTimeout>;
		let settled = false;
		const finish = (r: PoolResult, kill: boolean) => {
			if (settled) return;
			settled = true;
			slot.cancel = null;
			clearTimeout(slice);
			clearTimeout(total);
			worker.removeEventListener('message', onMessage);
			worker.removeEventListener('error', onError);
			slot.jobs++;
			slot.bytes += size;
			if (ocr) slot.ocr++;
			if (kill || (!ocr && (slot.jobs >= RECYCLE_JOBS || slot.bytes >= RECYCLE_BYTES))) this.#retire(slot);
			else if (slot.ocr >= OCR_BATCH) {
				worker.postMessage({ type: 'reset' } satisfies ToWorker);
				slot.ocr = 0;
			}
			slot.busy = false;
			slot.running = null;
			task.resolve(r);
			if (!this.#closed) this.#drain();
		};
		const arm = () => {
			clearTimeout(slice);
			slice = setTimeout(() => finish({ ok: false, reason: 'timeout' }, true), sliceMs);
		};
		const total = setTimeout(() => finish({ ok: false, reason: 'timeout' }, true), this.#options.jobMs ?? JOB_MS);
		const onMessage = (e: MessageEvent<FromWorker>) => {
			const m = e.data;
			if (!m || typeof m !== 'object' || m.id !== id) return;
			if (m.type === 'tick') arm();
			else if (m.type === 'done') finish({ ok: true, result: m.result }, false);
			else if (m.type === 'error') finish({ ok: false, reason: 'crashed' }, true);
		};
		const onError = () => finish({ ok: false, reason: 'crashed' }, true);
		worker.addEventListener('message', onMessage);
		worker.addEventListener('error', onError);
		slot.cancel = () => finish({ ok: false, reason: 'unavailable' }, true);
		arm();
		const message: ToWorker = { type: 'job', id, request: task.request };
		worker.postMessage(message, [task.request.bytes.buffer]);
	}
}
