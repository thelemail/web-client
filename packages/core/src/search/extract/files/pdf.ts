import 'pdfjs-dist/build/pdf.worker.mjs';
import { OPS, getDocument } from 'pdfjs-dist';
import { recognize } from './ocr';
import { OCR_LIMITS, fitPixels, grayscale, poorTextLayer } from './scan';
import { Stop, type Sink } from './sink';

export type PdfAssets = ReadonlyMap<string, Uint8Array>;

let assets: PdfAssets = new Map();

const FILE_PAGES = 500;

export function setPdfAssets(next: PdfAssets): void {
	assets = next;
}

const DIRS: Record<string, string> = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm' };

class AssetData {
	constructor(_: unknown) {}

	async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
		const dir = DIRS[kind];
		const bytes = dir ? assets.get(`${dir}/${filename}`) : undefined;
		if (!bytes) throw new Error('asset');
		return bytes.slice();
	}
}

interface TextItem {
	str?: string;
	hasEOL?: boolean;
}

function pageText(items: readonly TextItem[]): string {
	let out = '';
	for (const item of items) {
		if (typeof item.str !== 'string') continue;
		out += item.str;
		if (item.hasEOL) out += '\n';
	}
	return out;
}

function stateOf(error: unknown): Stop {
	if (error instanceof Stop) return error;
	const name = (error as { name?: string } | null)?.name;
	if (name === 'PasswordException') return new Stop('password_required');
	return new Stop('malformed');
}

function open(bytes: Uint8Array, render: boolean) {
	return getDocument({
		data: bytes,
		BinaryDataFactory: AssetData,
		useWorkerFetch: false,
		cMapUrl: 'cmaps/',
		cMapPacked: true,
		standardFontDataUrl: 'standard_fonts/',
		useWasm: render,
		wasmUrl: 'wasm/',
		useSystemFonts: false,
		disableFontFace: true,
		enableXfa: false,
		isOffscreenCanvasSupported: render,
		isImageDecoderSupported: false,
		disableAutoFetch: true,
		disableStream: true,
		disableRange: true,
		stopAtErrors: false,
		maxImageSize: render ? OCR_LIMITS.maxDecodePixels : 0,
		verbosity: 0
	} as Parameters<typeof getDocument>[0]);
}

export async function extractPdf(bytes: Uint8Array, sink: Sink): Promise<void> {
	const task = open(bytes, false);
	let poor = false;
	try {
		const doc = await task.promise;
		sink.tick();
		const pages = Math.min(doc.numPages, sink.limits.maxPages);
		for (let n = 1; n <= pages; n++) {
			const page = await doc.getPage(n);
			const content = await page.getTextContent({ includeMarkedContent: false });
			page.cleanup();
			const text = pageText(content.items as TextItem[]);
			poor ||= poorTextLayer(text);
			sink.add(`page:${n}`, text);
			sink.tick();
		}
		sink.ocr = poor;
		if (doc.numPages > pages) throw new Stop('partial');
	} catch (error) {
		throw stateOf(error);
	} finally {
		await task.destroy().catch(() => undefined);
	}
}

export type OcrPage =
	| { state: 'page'; page: number; pages: number; text: string; confidence: number; reduced: boolean; image: boolean }
	| { state: 'done'; pages: number }
	| { state: 'limit' }
	| { state: 'malformed' }
	| { state: 'password_required' }
	| { state: 'unsupported' };

const IMAGE_OPS: ReadonlySet<number> = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject]);

async function paintsImage(page: { getOperatorList(): Promise<{ fnArray: number[] }> }): Promise<boolean> {
	const list = await page.getOperatorList();
	return list.fnArray.some((op) => IMAGE_OPS.has(op));
}

async function renderPage(page: Awaited<ReturnType<Awaited<ReturnType<typeof open>['promise']>['getPage']>>) {
	const base = page.getViewport({ scale: 1 });
	const fit = fitPixels(base.width * (OCR_LIMITS.maxDpi / 72), base.height * (OCR_LIMITS.maxDpi / 72), OCR_LIMITS.maxPixels);
	const scale = (OCR_LIMITS.maxDpi / 72) * fit;
	const viewport = page.getViewport({ scale });
	const width = Math.max(1, Math.floor(viewport.width));
	const height = Math.max(1, Math.floor(viewport.height));
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) throw new Stop('malformed');
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, width, height);
	await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport, annotationMode: 0 } as Parameters<typeof page.render>[0])
		.promise;
	return { image: grayscale(ctx.getImageData(0, 0, width, height).data, width, height, scale * 72), reduced: scale * 72 < OCR_LIMITS.minDpi };
}

export async function ocrPdf(bytes: Uint8Array, from: number, langs: string, tick: () => void): Promise<OcrPage> {
	const task = open(bytes, true);
	try {
		const doc = await task.promise;
		tick();
		const last = Math.min(doc.numPages, FILE_PAGES);
		for (let n = Math.max(1, from); n <= last; n++) {
			const page = await doc.getPage(n);
			const content = await page.getTextContent({ includeMarkedContent: false });
			tick();
			if (!poorTextLayer(pageText(content.items as TextItem[])) || !(await paintsImage(page))) {
				page.cleanup();
				continue;
			}
			const { image, reduced } = await renderPage(page);
			page.cleanup();
			tick();
			const out = await recognize(image, langs);
			return { state: 'page', page: n, pages: doc.numPages, text: out.text, confidence: out.confidence, reduced, image: false };
		}
		return { state: 'done', pages: doc.numPages };
	} catch (error) {
		const stop = stateOf(error);
		return stop.state === 'password_required' ? { state: 'password_required' } : { state: 'malformed' };
	} finally {
		await task.destroy().catch(() => undefined);
	}
}
