import { extract, parseMime, type Extracted } from './extract';
import { extractFile, isPdf, type FileText, type Tick } from './files/index';
import { ocrLangs, ocrPack, recognize } from './files/ocr';
import { ocrPdf, type OcrPage } from './files/pdf';
import { decodeImage, ocrSource } from './files/scan';

export type ParseRequest =
	| { kind: 'mime'; bytes: Uint8Array }
	| { kind: 'draft'; bytes: Uint8Array }
	| { kind: 'file'; bytes: Uint8Array; filename: string; mime: string }
	| { kind: 'part'; bytes: Uint8Array; index: number; filename: string; mime: string }
	| { kind: 'ocr'; bytes: Uint8Array; filename: string; mime: string; from: number; langs: string | null; part?: number };

export type { OcrPage } from './files/pdf';

export interface OcrOutcome {
	page: OcrPage;
	pack: string;
}

export type ParseResult = { kind: 'message'; value: Extracted } | { kind: 'file'; value: FileText } | { kind: 'ocr'; value: OcrOutcome };

const MALFORMED: FileText = { state: 'malformed', parts: [], warnings: 0 };

function bytesOf(content: ArrayBuffer | Uint8Array | string): Uint8Array {
	if (typeof content === 'string') return new TextEncoder().encode(content);
	return content instanceof Uint8Array ? content : new Uint8Array(content);
}

async function part(request: Extract<ParseRequest, { kind: 'part' }>, tick: Tick): Promise<FileText> {
	let content: ArrayBuffer | Uint8Array | string | undefined;
	try {
		content = (await parseMime(request.bytes)).attachments[request.index]?.content;
	} catch {
		return MALFORMED;
	}
	if (content === undefined) return MALFORMED;
	tick();
	return extractFile({ bytes: bytesOf(content), filename: request.filename, mime: request.mime }, tick);
}

async function ocrBytes(request: Extract<ParseRequest, { kind: 'ocr' }>): Promise<Uint8Array | null> {
	if (request.part === undefined) return request.bytes;
	try {
		const content = (await parseMime(request.bytes)).attachments[request.part]?.content;
		return content === undefined ? null : bytesOf(content);
	} catch {
		return null;
	}
}

async function ocr(request: Extract<ParseRequest, { kind: 'ocr' }>, tick: Tick): Promise<OcrPage> {
	const bytes = await ocrBytes(request);
	if (!bytes) return { state: 'malformed' };
	tick();
	const langs = ocrLangs(request.langs);
	const source = ocrSource(request.filename, request.mime, isPdf(bytes));
	if (source === 'pdf') return ocrPdf(bytes, request.from, langs, tick);
	if (source !== 'image') return { state: 'unsupported' };
	if (request.from > 1) return { state: 'done', pages: 1 };
	const decoded = await decodeImage(bytes, request.mime);
	if (decoded === 'limit') return { state: 'limit' };
	if (decoded === 'malformed') return { state: 'malformed' };
	tick();
	const out = await recognize(decoded.image, langs);
	return { state: 'page', page: 1, pages: 1, text: out.text, confidence: out.confidence, reduced: decoded.reduced, image: true };
}

export async function parse(request: ParseRequest, tick: Tick): Promise<ParseResult> {
	switch (request.kind) {
		case 'mime':
		case 'draft':
			return { kind: 'message', value: await extract(request) };
		case 'file':
			return { kind: 'file', value: await extractFile(request, tick) };
		case 'part':
			return { kind: 'file', value: await part(request, tick) };
		case 'ocr':
			return { kind: 'ocr', value: { page: await ocr(request, tick), pack: ocrPack() } };
	}
}
