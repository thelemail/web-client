import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

const MANIFEST = 'virtual:parser-ocr-assets';
const MANIFEST_FILE = join(import.meta.dirname, 'ocr-manifest.json');
const WORKSPACE = join(import.meta.dirname, '..');
const BUNDLE_DIR = '_app/immutable/assets';
const LICENSE_DIR = 'licenses/ocr';
const RAW = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast';

interface PinnedFile {
	id: string;
	source: 'package' | 'tessdata';
	path: string;
	size: number;
	sha256: string;
}

interface PinnedLicense {
	covers: string[];
	source: 'package' | 'repo';
	path: string;
	sha256: string;
}

interface Pinned {
	tessdata: { commit: string };
	files: PinnedFile[];
	licenses: PinnedLicense[];
}

interface Bundle {
	fileName: string;
	bytes: Buffer;
	manifest: {
		path: string;
		size: number;
		sha256: string;
		entries: { id: string; offset: number; size: number; sha256: string }[];
	};
	licenses: { fileName: string; bytes: Buffer }[];
}

export interface OcrAssetOptions {
	cacheDir?: string;
}

function sha256(bytes: Buffer): string {
	return createHash('sha256').update(bytes).digest('hex');
}

function packageFile(appRoot: string, spec: string): string {
	const [name, ...rest] = spec.split('/');
	const require = createRequire(join(appRoot, 'package.json'));
	return join(dirname(require.resolve(`${name}/package.json`)), ...rest);
}

function checked(bytes: Buffer, want: { size?: number; sha256: string }, label: string): Buffer {
	const got = sha256(bytes);
	if ((want.size !== undefined && bytes.length !== want.size) || got !== want.sha256) {
		throw new Error(`ocr assets: ${label} does not match the manifest (size ${bytes.length}, sha256 ${got})`);
	}
	return bytes;
}

async function tessdata(pinned: Pinned, file: PinnedFile, cacheDir: string): Promise<Buffer> {
	const target = join(cacheDir, file.sha256);
	if (existsSync(target)) {
		const cached = readFileSync(target);
		if (cached.length === file.size && sha256(cached) === file.sha256) return cached;
		rmSync(target, { force: true });
	}
	const res = await fetch(`${RAW}/${pinned.tessdata.commit}/${file.path}`, { redirect: 'follow' });
	if (!res.ok) throw new Error(`ocr assets: ${file.path} fetch failed with ${res.status}`);
	const bytes = checked(Buffer.from(await res.arrayBuffer()), file, file.path);
	mkdirSync(cacheDir, { recursive: true });
	const part = `${target}.${process.pid}.part`;
	writeFileSync(part, bytes);
	renameSync(part, target);
	return bytes;
}

async function build(appRoot: string, cacheDir: string): Promise<Bundle> {
	const pinned = JSON.parse(readFileSync(MANIFEST_FILE, 'utf8')) as Pinned;
	const parts: Buffer[] = [];
	const entries: Bundle['manifest']['entries'] = [];
	let offset = 0;
	for (const file of pinned.files) {
		const bytes = file.source === 'package' ? checked(readFileSync(packageFile(appRoot, file.path)), file, file.path) : await tessdata(pinned, file, cacheDir);
		entries.push({ id: file.id, offset, size: bytes.length, sha256: file.sha256 });
		parts.push(bytes);
		offset += bytes.length;
	}
	const bytes = Buffer.concat(parts);
	const digest = sha256(bytes);
	const fileName = `${BUNDLE_DIR}/ocr-${digest.slice(0, 16)}.bin`;
	const licenses = pinned.licenses.map((l) => {
		const path = l.source === 'repo' ? join(WORKSPACE, l.path) : packageFile(appRoot, l.path);
		return { fileName: `${LICENSE_DIR}/${l.sha256}.txt`, bytes: checked(readFileSync(path), l, l.path) };
	});
	return { fileName, bytes, manifest: { path: `/${fileName}`, size: bytes.length, sha256: digest, entries }, licenses };
}

export function ocrAssets(appRoot: string, options: OcrAssetOptions = {}): Plugin {
	const cacheDir = options.cacheDir ?? process.env.THELEMAIL_OCR_CACHE ?? join(homedir(), '.cache', 'thelemail', 'ocr');
	let cached: Promise<Bundle> | null = null;
	const bundle = () => (cached ??= build(appRoot, cacheDir));
	return {
		name: 'thelemail:ocr-assets',
		resolveId(id) {
			return id === MANIFEST ? `\0${MANIFEST}` : null;
		},
		async load(id) {
			if (id !== `\0${MANIFEST}`) return null;
			return `export default ${JSON.stringify((await bundle()).manifest)};`;
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				void bundle().then(({ manifest, bytes }) => {
					if ((req.url ?? '').split('?')[0] !== manifest.path) return next();
					res.setHeader('Content-Type', 'application/octet-stream');
					res.end(bytes);
				}, next);
			});
		},
		async generateBundle() {
			if (this.environment.config.consumer !== 'client') return;
			const { fileName, bytes, licenses } = await bundle();
			this.emitFile({ type: 'asset', fileName, source: bytes });
			for (const l of licenses) this.emitFile({ type: 'asset', fileName: l.fileName, source: l.bytes });
		}
	};
}
