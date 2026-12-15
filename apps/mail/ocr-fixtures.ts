import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const OUT = join(import.meta.dirname, '..', '..', 'packages', 'core', 'src', 'search', 'extract', 'files', 'ocr-fixtures');

interface Sheet {
	lang: string;
	lines: string[];
	probes: string[];
}

const SHEETS: Record<string, Sheet> = {
	eng: { lang: 'eng', lines: ['Invoice QX4471 from Calloway Freight', 'Total due 1284.50 by the third of March'], probes: ['QX4471', 'Calloway', 'Freight'] },
	por: { lang: 'por', lines: ['Fatura de serviço para Calloway Lda', 'Pagamento até três de março'], probes: ['Fatura', 'Calloway', 'Pagamento'] },
	rus: { lang: 'rus', lines: ['Счёт за доставку для Каллоуэй', 'Оплатить до третьего марта'], probes: ['доставку', 'Каллоуэй', 'Оплатить'] },
	fra: { lang: 'fra', lines: ['Facture de livraison pour Calloway', 'À régler avant le trois mars'], probes: ['Facture', 'Calloway', 'livraison'] },
	deu: { lang: 'deu', lines: ['Rechnung für Lieferung an Calloway', 'Zahlbar bis zum dritten März'], probes: ['Rechnung', 'Calloway', 'Lieferung'] }
};

interface Raster {
	width: number;
	height: number;
	gray: number[];
	png: string;
	jpeg: string;
	webp: string;
}

function b64(data: string): Buffer {
	return Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
}

function bmp(width: number, height: number, gray: number[]): Buffer {
	const row = Math.ceil((width * 3) / 4) * 4;
	const size = 54 + row * height;
	const out = Buffer.alloc(size);
	out.write('BM', 0, 'latin1');
	out.writeUInt32LE(size, 2);
	out.writeUInt32LE(54, 10);
	out.writeUInt32LE(40, 14);
	out.writeInt32LE(width, 18);
	out.writeInt32LE(height, 22);
	out.writeUInt16LE(1, 26);
	out.writeUInt16LE(24, 28);
	out.writeUInt32LE(row * height, 34);
	out.writeInt32LE(11811, 38);
	out.writeInt32LE(11811, 42);
	for (let y = 0; y < height; y++) {
		const base = 54 + (height - 1 - y) * row;
		for (let x = 0; x < width; x++) {
			const v = gray[y * width + x];
			out[base + x * 3] = v;
			out[base + x * 3 + 1] = v;
			out[base + x * 3 + 2] = v;
		}
	}
	return out;
}

function lzw(indices: Uint8Array, minCode: number): Buffer {
	const clear = 1 << minCode;
	const end = clear + 1;
	const bytes: number[] = [];
	let bitBuf = 0;
	let bitCount = 0;
	let size = minCode + 1;
	const emit = (code: number) => {
		bitBuf |= code << bitCount;
		bitCount += size;
		while (bitCount >= 8) {
			bytes.push(bitBuf & 0xff);
			bitBuf >>>= 8;
			bitCount -= 8;
		}
	};
	let dict = new Map<string, number>();
	let next = end + 1;
	const reset = () => {
		dict = new Map();
		next = end + 1;
		size = minCode + 1;
	};
	emit(clear);
	let prefix = String(indices[0]);
	let prefixCode = indices[0];
	for (let i = 1; i < indices.length; i++) {
		const k = indices[i];
		const key = `${prefix},${k}`;
		const hit = dict.get(key);
		if (hit !== undefined) {
			prefix = key;
			prefixCode = hit;
			continue;
		}
		emit(prefixCode);
		if (next < 4096) {
			dict.set(key, next++);
			if (next > 1 << size && size < 12) size++;
		} else {
			emit(clear);
			reset();
		}
		prefix = String(k);
		prefixCode = k;
	}
	emit(prefixCode);
	emit(end);
	if (bitCount > 0) bytes.push(bitBuf & 0xff);
	const blocks: number[] = [];
	for (let i = 0; i < bytes.length; i += 255) {
		const chunk = bytes.slice(i, i + 255);
		blocks.push(chunk.length, ...chunk);
	}
	blocks.push(0);
	return Buffer.from(blocks);
}

function gif(width: number, height: number, gray: number[]): Buffer {
	const head = Buffer.alloc(13);
	head.write('GIF89a', 0, 'latin1');
	head.writeUInt16LE(width, 6);
	head.writeUInt16LE(height, 8);
	head[10] = 0xf7;
	const palette = Buffer.alloc(256 * 3);
	for (let i = 0; i < 256; i++) palette.fill(i, i * 3, i * 3 + 3);
	const desc = Buffer.alloc(10);
	desc[0] = 0x2c;
	desc.writeUInt16LE(width, 5);
	desc.writeUInt16LE(height, 7);
	const data = lzw(Uint8Array.from(gray), 8);
	return Buffer.concat([head, palette, desc, Buffer.from([8]), data, Buffer.from([0x3b])]);
}

function pdf(pages: { jpeg: Buffer; width: number; height: number }[], repeat = 1): Buffer {
	const objects: Buffer[] = [];
	const add = (body: Buffer | string) => {
		objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
		return objects.length;
	};
	const catalog = add('');
	const tree = add('');
	const images = pages.map((p) =>
		add(
			Buffer.concat([
				Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, 'latin1'),
				p.jpeg,
				Buffer.from('\nendstream', 'latin1')
			])
		)
	);
	const kids: number[] = [];
	for (let r = 0; r < repeat; r++) {
		pages.forEach((p, i) => {
			const w = 595;
			const h = Math.round((595 * p.height) / p.width);
			const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
			const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
			kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${images[i]} 0 R >> >> /Contents ${stream} 0 R >>`));
		});
	}
	objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${tree} 0 R >>`, 'latin1');
	objects[tree - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
	const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
	const offsets: number[] = [];
	let at = parts[0].length;
	objects.forEach((body, i) => {
		const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
		offsets.push(at);
		parts.push(chunk);
		at += chunk.length;
	});
	const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
	parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${at}\n%%EOF\n`, 'latin1'));
	return Buffer.concat(parts);
}

async function main(): Promise<void> {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	const render = async (lines: string[], width: number, height: number, size: number): Promise<Raster> =>
		page.evaluate(
			({ lines, width, height, size }) => {
				const canvas = document.createElement('canvas');
				canvas.width = width;
				canvas.height = height;
				const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
				ctx.fillStyle = '#fff';
				ctx.fillRect(0, 0, width, height);
				ctx.fillStyle = '#111';
				ctx.font = `${size}px Arial, Helvetica, sans-serif`;
				ctx.textBaseline = 'top';
				lines.forEach((line, i) => ctx.fillText(line, Math.round(size * 1.5), Math.round(size * 1.5 + i * size * 1.6)));
				const data = ctx.getImageData(0, 0, width, height).data;
				const gray: number[] = [];
				for (let i = 0; i < data.length; i += 4) gray.push(Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]));
				return { width, height, gray, png: canvas.toDataURL('image/png'), jpeg: canvas.toDataURL('image/jpeg', 0.92), webp: canvas.toDataURL('image/webp', 0.95) };
			},
			{ lines, width, height, size }
		);
	const cases: { file: string; mime: string; lang: string; pages: { page: number; text: string; probes: string[] }[]; limit?: 'pages' | 'pixels' }[] = [];
	const write = (file: string, bytes: Buffer) => writeFileSync(join(OUT, file), bytes);
	mkdirSync(OUT, { recursive: true });

	const sheet = async (key: string) => render(SHEETS[key].lines, 1400, 260, 40);
	const one = (file: string, mime: string, key: string) =>
		cases.push({ file, mime, lang: key, pages: [{ page: 1, text: SHEETS[key].lines.join('\n'), probes: SHEETS[key].probes }] });

	const eng = await sheet('eng');
	write('eng.png', b64(eng.png));
	one('eng.png', 'image/png', 'eng');
	const por = await sheet('por');
	write('por.jpg', b64(por.jpeg));
	one('por.jpg', 'image/jpeg', 'por');
	const rus = await sheet('rus');
	write('rus.webp', b64(rus.webp));
	one('rus.webp', 'image/webp', 'rus');
	const fra = await sheet('fra');
	write('fra.bmp', bmp(fra.width, fra.height, fra.gray));
	one('fra.bmp', 'image/bmp', 'fra');
	const deu = await sheet('deu');
	write('deu.gif', gif(deu.width, deu.height, deu.gray));
	one('deu.gif', 'image/gif', 'deu');

	const pageOf = async (key: string) => {
		const r = await render(SHEETS[key].lines, 1240, 1754, 40);
		const gray = await page.evaluate(({ width, height, gray }) => {
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const ctx = canvas.getContext('2d')!;
			const img = ctx.createImageData(width, height);
			gray.forEach((v, i) => img.data.set([v, v, v, 255], i * 4));
			ctx.putImageData(img, 0, 0);
			return canvas.toDataURL('image/jpeg', 0.9);
		}, r);
		return { jpeg: b64(gray), width: r.width, height: r.height };
	};
	const scanEng = await pageOf('eng');
	const scanDeu = await pageOf('deu');
	write('scan.pdf', pdf([scanEng, scanDeu]));
	cases.push({
		file: 'scan.pdf',
		mime: 'application/pdf',
		lang: 'eng+deu',
		pages: [
			{ page: 1, text: SHEETS.eng.lines.join('\n'), probes: SHEETS.eng.probes },
			{ page: 2, text: SHEETS.deu.lines.join('\n'), probes: SHEETS.deu.probes }
		]
	});
	const strip = await render(['Ledger page QX4471'], 1240, 160, 40);
	const stripJpeg = await page.evaluate(({ width, height, gray }) => {
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d')!;
		const img = ctx.createImageData(width, height);
		gray.forEach((v, i) => img.data.set([v, v, v, 255], i * 4));
		ctx.putImageData(img, 0, 0);
		return canvas.toDataURL('image/jpeg', 0.9);
	}, strip);
	write('long-scan.pdf', pdf([{ jpeg: b64(stripJpeg), width: strip.width, height: strip.height }], 60));
	cases.push({ file: 'long-scan.pdf', mime: 'application/pdf', lang: 'eng', pages: [{ page: 1, text: 'Ledger page QX4471', probes: ['QX4471'] }], limit: 'pages' });

	const big = await render(SHEETS.eng.lines, 4800, 2800, 96);
	write('oversized.png', b64(big.png));
	cases.push({ file: 'oversized.png', mime: 'image/png', lang: 'eng', pages: [{ page: 1, text: SHEETS.eng.lines.join('\n'), probes: ['QX4471'] }], limit: 'pixels' });

	writeFileSync(join(OUT, 'cases.json'), `${JSON.stringify({ tolerance: { cer: 0.05 }, cases }, null, '\t')}\n`);
	await browser.close();
}

await main();
