export const LEAF_SIZE = 96;
export const TILE_WIDTH = 256;

export interface EntryTile {
	width: number;
	path: string;
	fullPath?: string;
}

export function entryTile(n: number, treeSize: number): EntryTile {
	const width = Math.min(treeSize - n * TILE_WIDTH, TILE_WIDTH);
	const groups: string[] = [];
	let rest = n;
	do {
		groups.unshift(`${groups.length > 0 ? 'x' : ''}${String(rest % 1000).padStart(3, '0')}`);
		rest = Math.floor(rest / 1000);
	} while (rest > 0);
	const full = `tile/entries/${groups.join('/')}`;
	return width < TILE_WIDTH ? { width, path: `${full}.p/${width}`, fullPath: full } : { width, path: full };
}

export function parseEntryBundle(bundle: Uint8Array, width: number): Uint8Array {
	const framed = LEAF_SIZE + 2;
	const count = bundle.length / framed;
	if (!Number.isInteger(count) || count < width || count > TILE_WIDTH) {
		throw new Error(`entry bundle of ${bundle.length} bytes does not hold ${width} entries`);
	}
	const out = new Uint8Array(width * LEAF_SIZE);
	for (let i = 0; i < count; i++) {
		const at = i * framed;
		if (bundle[at] * 256 + bundle[at + 1] !== LEAF_SIZE) throw new Error(`entry ${i} is not ${LEAF_SIZE} bytes`);
		if (i < width) out.set(bundle.subarray(at + 2, at + framed), i * LEAF_SIZE);
	}
	return out;
}
