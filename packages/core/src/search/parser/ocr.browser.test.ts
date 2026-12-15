import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import cases from '../extract/files/ocr-fixtures/cases.json';
import type { OcrOutcome, OcrPage, ParseRequest } from '../extract/parse';
import { ParserClient } from '../sync/extractor';
import { ParserHost } from './host';

interface OcrCase {
	file: string;
	mime: string;
	lang: string;
	pages: { page: number; text: string; probes: string[] }[];
	limit?: 'pages' | 'pixels';
}

const FIXTURES = Object.fromEntries(
	Object.entries(import.meta.glob('../extract/files/ocr-fixtures/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>).map(([path, url]) => [
		path.split('/').pop()!,
		url
	])
);

let origin: string;
let host: ParserHost;
let client: ParserClient;
const bytes = new Map<string, Uint8Array>();

async function remote(): Promise<string[]> {
	return (await commands.networkSeen()).filter((url) => !url.startsWith('blob:') && !url.startsWith('data:'));
}

function normalize(text: string): string {
	return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function distance(a: string, b: string): number {
	const x = [...a];
	const y = [...b];
	let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
	for (let i = 1; i <= x.length; i++) {
		const cur = [i];
		for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
		prev = cur;
	}
	return prev[y.length];
}

function cer(expected: string, got: string): number {
	const want = normalize(expected);
	return distance(want, normalize(got)) / [...want].length;
}

async function ocr(c: OcrCase, from = 1): Promise<OcrOutcome> {
	const request: ParseRequest = { kind: 'ocr', bytes: bytes.get(c.file)!.slice(), filename: c.file, mime: c.mime, from, langs: null };
	const r = await client.parse(request, { source: '1:ocr', revision: 1 });
	if (!r.ok) throw new Error(`ocr failed: ${r.reason}`);
	if (r.result.kind !== 'ocr') throw new Error('expected an ocr result');
	return r.result.value;
}

function page(p: OcrPage): Extract<OcrPage, { state: 'page' }> {
	if (p.state !== 'page') throw new Error(`expected a page, got ${p.state}`);
	return p;
}

beforeAll(async () => {
	for (const c of cases.cases as OcrCase[]) bytes.set(c.file, new Uint8Array(await (await fetch(FIXTURES[c.file])).arrayBuffer()));
	origin = await commands.parserOrigin(location.origin);
	host = new ParserHost({ origin });
	client = new ParserClient(host.connect(true));
	await ocr((cases.cases as OcrCase[])[0]);
}, 300_000);

afterAll(() => {
	client?.close();
	host?.close();
});

describe('OCR in the isolated parser', () => {
	it('reads printed text in all five languages from every image format within tolerance and without a network request', async () => {
		const before = (await commands.parserRequests()).length;
		await commands.watchNetwork();
		for (const c of (cases.cases as OcrCase[]).filter((x) => !x.limit && !x.mime.includes('pdf'))) {
			const out = await ocr(c);
			const p = page(out.page);
			expect(out.pack).toBe('tessdata_fast-65727574');
			expect(p).toMatchObject({ page: 1, pages: 1, image: true, reduced: false });
			expect(cer(c.pages[0].text, p.text), `${c.file}: ${p.text}`).toBeLessThanOrEqual(cases.tolerance.cer);
			for (const probe of c.pages[0].probes) expect(p.text, c.file).toContain(probe);
			expect(p.confidence).toBeGreaterThan(60);
		}
		expect(await remote()).toEqual([]);
		expect((await commands.parserRequests()).slice(before)).toEqual([]);
	}, 300_000);

	it('reads a scanned PDF page by page and reports when it is done', async () => {
		const c = (cases.cases as OcrCase[]).find((x) => x.file === 'scan.pdf')!;
		await commands.watchNetwork();
		let from = 1;
		for (const want of c.pages) {
			const p = page((await ocr(c, from)).page);
			expect(p).toMatchObject({ page: want.page, pages: 2, image: false });
			expect(cer(want.text, p.text), p.text).toBeLessThanOrEqual(cases.tolerance.cer);
			for (const probe of want.probes) expect(p.text).toContain(probe);
			from = p.page + 1;
		}
		expect((await ocr(c, from)).page).toEqual({ state: 'done', pages: 2 });
		expect(await remote()).toEqual([]);
	}, 300_000);

	it('narrows recognition to the languages asked for', async () => {
		const c = (cases.cases as OcrCase[]).find((x) => x.file === 'rus.webp')!;
		const r = await client.parse({ kind: 'ocr', bytes: bytes.get(c.file)!.slice(), filename: c.file, mime: c.mime, from: 1, langs: 'eng' }, { source: '1:ocr', revision: 1 });
		if (!r.ok || r.result.kind !== 'ocr') throw new Error('ocr failed');
		expect(page(r.result.value.page).text).not.toContain('Каллоуэй');
	}, 120_000);

	it('scales an oversized image down to the pixel budget and says so', async () => {
		const c = (cases.cases as OcrCase[]).find((x) => x.limit === 'pixels')!;
		const p = page((await ocr(c)).page);
		expect(p.reduced).toBe(true);
		expect(p.text).toContain('QX4471');
	}, 120_000);

	it('skips pages whose text layer is good and leaves nothing to do for a text PDF', async () => {
		const { pdf } = await import('../extract/files/fixtures');
		const r = await client.parse({ kind: 'ocr', bytes: pdf(['Invoice QX4471 from Calloway Freight with a proper text layer']), filename: 'a.pdf', mime: 'application/pdf', from: 1, langs: null }, { source: '1:ocr', revision: 1 });
		if (!r.ok || r.result.kind !== 'ocr') throw new Error('ocr failed');
		expect(r.result.value.page).toEqual({ state: 'done', pages: 1 });
	}, 120_000);
});
