import { describe, expect, it } from 'vitest';
import type { FromWorker, ToWorker } from './messages';
import { Pool } from './pool';

type Behaviour = 'done' | 'hang' | 'tick-then-done' | 'crash' | 'error';

class FakeWorker extends EventTarget {
	static spawned = 0;
	terminated = false;
	received: ToWorker[] = [];
	behaviour: Behaviour;

	constructor(behaviour: Behaviour) {
		super();
		this.behaviour = behaviour;
		FakeWorker.spawned++;
	}

	#send(message: FromWorker): void {
		if (!this.terminated) this.dispatchEvent(new MessageEvent('message', { data: message }));
	}

	postMessage(message: ToWorker): void {
		this.received.push(message);
		if (message.type !== 'job') return;
		const { id } = message;
		const done = () => this.#send({ type: 'done', id, result: { kind: 'file', value: { state: 'complete', parts: [], warnings: 0 } } });
		if (this.behaviour === 'done') setTimeout(done, 5);
		else if (this.behaviour === 'tick-then-done') {
			let n = 0;
			const timer = setInterval(() => {
				this.#send({ type: 'tick', id });
				if (++n === 5) {
					clearInterval(timer);
					done();
				}
			}, 20);
		} else if (this.behaviour === 'crash') setTimeout(() => this.dispatchEvent(new Event('error')), 5);
		else if (this.behaviour === 'error') setTimeout(() => this.#send({ type: 'error', id }), 5);
	}

	terminate(): void {
		this.terminated = true;
	}
}

function pool(behaviour: Behaviour, sliceMs = 50, extra: [string, Uint8Array][] = [], size = 1) {
	const workers: FakeWorker[] = [];
	const p = new Pool({
		spawn: () => {
			const w = new FakeWorker(behaviour);
			workers.push(w);
			return w as unknown as Worker;
		},
		assets: new Map([['cmaps/a.bcmap', new Uint8Array([1, 2])], ...extra]),
		size,
		sliceMs,
		jobMs: 2000
	});
	return { p, workers };
}

const request = () => ({ kind: 'mime' as const, bytes: new Uint8Array(4) });
const ocrRequest = () => ({ kind: 'ocr' as const, bytes: new Uint8Array(4), filename: 'scan.png', mime: 'image/png', from: 1, langs: null });
const OCR_ASSETS: [string, Uint8Array][] = [
	['ocr/tesseract-core-simd-lstm.wasm', new Uint8Array([9])],
	['tessdata/eng.traineddata', new Uint8Array([8])]
];

function ids(m: ToWorker): string[] {
	return m.type === 'init' || m.type === 'ocr' ? m.assets.map(([id]) => id) : [];
}

describe('parser pool', () => {
	it('sends verified assets before the first job', async () => {
		const { p, workers } = pool('done');
		expect(await p.run(request())).toMatchObject({ ok: true });
		expect(workers[0].received.map((m) => m.type)).toEqual(['init', 'job']);
	});

	it('kills a worker that stops reporting progress', async () => {
		const { p, workers } = pool('hang');
		expect(await p.run(request())).toEqual({ ok: false, reason: 'timeout' });
		expect(workers[0].terminated).toBe(true);
	});

	it('keeps a worker alive while it reports progress', async () => {
		const { p, workers } = pool('tick-then-done', 50);
		expect(await p.run(request())).toMatchObject({ ok: true });
		expect(workers[0].terminated).toBe(false);
	});

	it('replaces a worker after a crash or an error', async () => {
		const crash = pool('crash');
		expect(await crash.p.run(request())).toEqual({ ok: false, reason: 'crashed' });
		expect(crash.workers[0].terminated).toBe(true);
		const error = pool('error');
		expect(await error.p.run(request())).toEqual({ ok: false, reason: 'crashed' });
		await error.p.run(request());
		expect(error.workers).toHaveLength(2);
	});

	it('runs jobs one at a time on a single slot and recycles after a batch', async () => {
		const { p, workers } = pool('done');
		const results = await Promise.all(Array.from({ length: 25 }, () => p.run(request())));
		expect(results.every((r) => r.ok)).toBe(true);
		expect(workers).toHaveLength(2);
		expect(workers[0].terminated).toBe(true);
	});

	it('refuses OCR when the frame did not load the OCR assets', async () => {
		const { p, workers } = pool('done');
		expect(await p.run(ocrRequest())).toEqual({ ok: false, reason: 'unavailable' });
		expect(workers).toHaveLength(0);
	});

	it('hands OCR assets to a worker only before its first OCR job', async () => {
		const { p, workers } = pool('done', 50, OCR_ASSETS);
		await p.run(request());
		expect(workers[0].received.map(ids)[0]).toEqual(['cmaps/a.bcmap']);
		await p.run(ocrRequest());
		await p.run(ocrRequest());
		const sent = workers.flatMap((w) => w.received.filter((m) => m.type === 'ocr').map(ids));
		expect(sent).toEqual([['ocr/tesseract-core-simd-lstm.wasm', 'tessdata/eng.traineddata']]);
	});

	it('resets the OCR engine after a batch and before ordinary text work without a new worker', async () => {
		const { p, workers } = pool('done', 50, OCR_ASSETS);
		for (let i = 0; i < 8; i++) await p.run(ocrRequest());
		expect(workers[0].received.filter((m) => m.type === 'reset')).toHaveLength(1);
		await p.run(ocrRequest());
		await p.run(request());
		expect(workers).toHaveLength(1);
		expect(workers[0].terminated).toBe(false);
		expect(workers[0].received.map((m) => m.type).slice(-3)).toEqual(['job', 'reset', 'job']);
	});

	it('runs one OCR job at a time even with two slots', async () => {
		const { p, workers } = pool('done', 50, OCR_ASSETS, 2);
		const results = await Promise.all([p.run(ocrRequest()), p.run(ocrRequest()), p.run(request())]);
		expect(results.every((r) => r.ok)).toBe(true);
		const ocrWorkers = workers.filter((w) => w.received.some((m) => m.type === 'job' && m.request.kind === 'ocr'));
		expect(ocrWorkers).toHaveLength(1);
	});

	it('fails queued work on close', async () => {
		const { p } = pool('hang', 10_000);
		const first = p.run(request());
		const second = p.run(request());
		p.close();
		expect(await first).toEqual({ ok: false, reason: 'unavailable' });
		expect(await second).toEqual({ ok: false, reason: 'unavailable' });
		expect(await p.run(request())).toEqual({ ok: false, reason: 'unavailable' });
	});
});
