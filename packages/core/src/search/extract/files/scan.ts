export const OCR_LIMITS = {
	pages: 50,
	documentMs: 60_000,
	pageMs: 15_000,
	maxPixels: 12_000_000,
	maxDecodePixels: 64_000_000,
	minDpi: 150,
	maxDpi: 200,
	lowConfidence: 60,
	batch: 8
} as const;

const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/pjpeg', 'image/webp', 'image/bmp', 'image/x-ms-bmp', 'image/gif']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'jpe', 'webp', 'bmp', 'dib', 'gif']);

export type OcrSource = 'image' | 'pdf';

export interface Gray {
	width: number;
	height: number;
	pixels: Uint8Array;
	dpi: number;
}

export function ocrSource(filename: string, mime: string, pdf: boolean): OcrSource | null {
	if (pdf) return 'pdf';
	const ext = filename.toLowerCase().split('.').pop() ?? '';
	if (IMAGE_MIME.has(mime.toLowerCase()) || IMAGE_EXT.has(ext)) return 'image';
	return null;
}

export function poorTextLayer(text: string): boolean {
	let useful = 0;
	let junk = 0;
	for (const ch of text) {
		if (ch === '�' || /\p{Co}/u.test(ch)) junk++;
		else if (/[\p{L}\p{N}]/u.test(ch)) useful++;
	}
	return useful < 16 || junk * 3 > useful;
}

export function grayscale(rgba: Uint8ClampedArray, width: number, height: number, dpi: number): Gray {
	const pixels = new Uint8Array(width * height);
	for (let i = 0, j = 0; j < pixels.length; i += 4, j++) {
		const a = rgba[i + 3] / 255;
		const l = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
		pixels[j] = Math.round(l * a + 255 * (1 - a));
	}
	return { width, height, pixels, dpi };
}

function u16be(b: Uint8Array, o: number): number {
	return (b[o] << 8) | b[o + 1];
}

function u16le(b: Uint8Array, o: number): number {
	return b[o] | (b[o + 1] << 8);
}

function u32be(b: Uint8Array, o: number): number {
	return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
}

function i32le(b: Uint8Array, o: number): number {
	return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
}

export function imageSize(b: Uint8Array): { width: number; height: number } | null {
	if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: u32be(b, 16), height: u32be(b, 20) };
	if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: u16le(b, 6), height: u16le(b, 8) };
	if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4d) return { width: Math.abs(i32le(b, 18)), height: Math.abs(i32le(b, 22)) };
	if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
		const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
		if (chunk === 'VP8X') return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
		if (chunk === 'VP8L') {
			const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
			return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
		}
		if (chunk === 'VP8 ') return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
		return null;
	}
	if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
		let o = 2;
		while (o + 9 < b.length) {
			if (b[o] !== 0xff) return null;
			const marker = b[o + 1];
			if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
				o += 2;
				continue;
			}
			const len = u16be(b, o + 2);
			if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: u16be(b, o + 7), height: u16be(b, o + 5) };
			o += 2 + len;
		}
	}
	return null;
}

export function fitPixels(width: number, height: number, max: number): number {
	const px = width * height;
	return px <= max ? 1 : Math.sqrt(max / px);
}

export async function decodeImage(bytes: Uint8Array, mime: string): Promise<{ image: Gray; reduced: boolean } | 'limit' | 'malformed'> {
	const size = imageSize(bytes);
	if (!size || size.width < 1 || size.height < 1) return 'malformed';
	if (size.width * size.height > OCR_LIMITS.maxDecodePixels) return 'limit';
	const scale = fitPixels(size.width, size.height, OCR_LIMITS.maxPixels);
	const width = Math.max(1, Math.floor(size.width * scale));
	const height = Math.max(1, Math.floor(size.height * scale));
	let bitmap: ImageBitmap;
	try {
		bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mime || 'application/octet-stream' }), scale < 1 ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' } : {});
	} catch {
		return 'malformed';
	}
	try {
		const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) return 'malformed';
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, bitmap.width, bitmap.height);
		ctx.drawImage(bitmap, 0, 0);
		const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
		return { image: grayscale(data, bitmap.width, bitmap.height, 300 * scale), reduced: scale < 1 };
	} finally {
		bitmap.close();
	}
}
