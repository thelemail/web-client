/// <reference path="./tesseract.d.ts" />
import TesseractCore from 'tesseract.js-core/tesseract-core-simd-lstm.js';
import { OCR_LANGS, OCR_PACK } from '../epochs';
import type { Gray } from './scan';

export const OCR_CORE = 'ocr/tesseract-core-simd-lstm.wasm';

export type OcrAssets = ReadonlyMap<string, Uint8Array>;

const OEM_LSTM_ONLY = 1;

export interface Recognized {
	text: string;
	confidence: number;
}

interface TessApi {
	Init(path: null, langs: string, oem: number): number;
	SetVariable(name: string, value: string): boolean;
	SetImageFile(exif: number, angle: number): number;
	Recognize(monitor: null): number;
	GetUTF8Text(): string;
	MeanTextConf(): number;
	Clear(): void;
	End(): void;
	delete(): void;
}

interface TessModule {
	TessBaseAPI: new () => TessApi;
	FS: {
		writeFile(path: string, data: Uint8Array): void;
		unlink(path: string): void;
	};
}

let assets: OcrAssets = new Map();
let core: Promise<TessModule> | null = null;
let api: TessApi | null = null;
let apiLangs = '';

export function setOcrAssets(next: OcrAssets): void {
	assets = next;
}

export function ocrLangs(langs: string | null | undefined): string {
	if (!langs) return OCR_LANGS.join('+');
	const wanted = langs.split('+').filter((l): l is (typeof OCR_LANGS)[number] => (OCR_LANGS as readonly string[]).includes(l));
	return wanted.length ? OCR_LANGS.filter((l) => wanted.includes(l)).join('+') : OCR_LANGS.join('+');
}

export function ocrPack(): string {
	return OCR_PACK;
}

function asset(id: string): Uint8Array {
	const bytes = assets.get(id);
	if (!bytes) throw new Error('ocr asset');
	return bytes;
}

async function module(): Promise<TessModule> {
	core ??= (TesseractCore as unknown as (arg: object) => Promise<TessModule>)({
		wasmBinary: asset(OCR_CORE).slice(),
		locateFile: () => '',
		print: () => undefined,
		printErr: () => undefined
	});
	return core;
}

async function engine(langs: string): Promise<{ m: TessModule; tess: TessApi }> {
	if (api && apiLangs !== langs) resetOcr();
	const m = await module();
	if (api) return { m, tess: api };
	const files = langs.split('+').map((lang) => `./${lang}.traineddata`);
	langs.split('+').forEach((lang, i) => m.FS.writeFile(files[i], asset(`tessdata/${lang}.traineddata`).slice()));
	const next = new m.TessBaseAPI();
	const status = next.Init(null, langs, OEM_LSTM_ONLY);
	for (const f of files) m.FS.unlink(f);
	if (status !== 0) {
		next.delete();
		resetOcr();
		throw new Error('ocr init');
	}
	api = next;
	apiLangs = langs;
	return { m, tess: next };
}

function pgm(image: Gray): Uint8Array {
	const header = new TextEncoder().encode(`P5\n${image.width} ${image.height}\n255\n`);
	const out = new Uint8Array(header.length + image.pixels.length);
	out.set(header);
	out.set(image.pixels, header.length);
	return out;
}

export async function recognize(image: Gray, langs: string): Promise<Recognized> {
	const { m, tess } = await engine(langs);
	try {
		m.FS.writeFile('/input', pgm(image));
		tess.SetVariable('user_defined_dpi', String(Math.round(image.dpi)));
		if (tess.SetImageFile(1, 0) === 1) throw new Error('ocr image');
		tess.Recognize(null);
		const text = tess.GetUTF8Text() ?? '';
		const confidence = Math.max(0, Math.min(100, Math.round(tess.MeanTextConf())));
		tess.Clear();
		m.FS.unlink('/input');
		return { text, confidence };
	} catch (error) {
		resetOcr();
		throw error;
	}
}

export function resetOcr(): void {
	try {
		api?.End();
		api?.delete();
	} catch {
		api = null;
	}
	api = null;
	apiLangs = '';
	core = null;
}
