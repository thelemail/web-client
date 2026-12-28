import { openDatabase } from '$core/idb-open';
import type { IndexHead, IndexStore } from './leaf-index';

const DB_NAME = 'thelemail-tlog-index';
const DB_VERSION = 1;
const HEADS = 'heads';
const TILES = 'tiles';

interface StoredTile {
	origin: string;
	n: number;
	leaves: Uint8Array;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openIndexDb(): Promise<IDBDatabase> {
	dbPromise ??= openDatabase(DB_NAME, DB_VERSION, (db) => {
		db.createObjectStore(HEADS, { keyPath: 'origin' });
		db.createObjectStore(TILES, { keyPath: ['origin', 'n'] });
	})
		.then((db) => {
			const forget = () => {
				dbPromise = null;
			};
			db.onclose = forget;
			db.onversionchange = () => {
				db.close();
				forget();
			};
			return db;
		})
		.catch((err) => {
			dbPromise = null;
			throw err;
		});
	return dbPromise;
}

function tileRange(origin: string, from = 0): IDBKeyRange {
	return IDBKeyRange.bound([origin, from], [origin, Infinity]);
}

function done(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error ?? new Error('log index transaction aborted'));
	});
}

export const tlogIndexStore: IndexStore = {
	async head(origin) {
		const tx = (await openIndexDb()).transaction(HEADS, 'readonly');
		const req = tx.objectStore(HEADS).get(origin);
		await done(tx);
		return (req.result as IndexHead | undefined) ?? null;
	},
	async tiles(origin) {
		const tx = (await openIndexDb()).transaction(TILES, 'readonly');
		const req = tx.objectStore(TILES).getAll(tileRange(origin));
		await done(tx);
		const tiles = req.result as StoredTile[];
		if (tiles.some((tile, i) => tile.n !== i)) throw new Error('stored tiles have a gap');
		return tiles.map((tile) => tile.leaves);
	},
	async save(head, firstTile, tiles) {
		const tx = (await openIndexDb()).transaction([HEADS, TILES], 'readwrite', { durability: 'relaxed' });
		const store = tx.objectStore(TILES);
		store.delete(tileRange(head.origin, firstTile));
		tiles.forEach((leaves, i) => store.put({ origin: head.origin, n: firstTile + i, leaves } satisfies StoredTile));
		tx.objectStore(HEADS).put(head);
		await done(tx);
	}
};
