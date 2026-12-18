import { openDatabase } from '../idb-open';
import type {
	DpopAdoptArgs,
	DpopForgetArgs,
	DpopProofArgs,
	DpopProofResponse
} from '../keystore/protocol';
import { createProof } from './proof';

const DB_NAME = 'thelemail-dpop';
const DB_VERSION = 1;
const STORE = 'keys';
const PENDING_PREFIX = 'pending:';
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

interface StoredKey {
	privateKey: CryptoKey;
	publicKey: CryptoKey;
	createdAt: number;
}

let opening: Promise<IDBDatabase> | null = null;
const volatile = new Map<string, StoredKey>();
const resolving = new Map<string, Promise<StoredKey>>();

function database(): Promise<IDBDatabase> {
	if (!opening) {
		opening = openDatabase(DB_NAME, DB_VERSION, (db) => {
			if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
		}).then(
			(db) => {
				db.onversionchange = () => {
					db.close();
					opening = null;
				};
				void prunePending(db).catch(() => undefined);
				return db;
			},
			(err) => {
				opening = null;
				throw err;
			}
		);
	}
	return opening;
}

function transact<T>(
	db: IDBDatabase,
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore, done: (value: T) => void) => void
): Promise<T> {
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE, mode);
		let result: T;
		run(tx.objectStore(STORE), (value) => {
			result = value;
		});
		tx.oncomplete = () => resolve(result);
		tx.onerror = () => reject(tx.error ?? new Error('dpop: key store failed'));
		tx.onabort = () => reject(tx.error ?? new Error('dpop: key store aborted'));
	});
}

function prunePending(db: IDBDatabase): Promise<void> {
	const cutoff = Date.now() - PENDING_TTL_MS;
	return transact<void>(db, 'readwrite', (store, done) => {
		const range = IDBKeyRange.bound(PENDING_PREFIX, `${PENDING_PREFIX}\uffff`);
		const req = store.openCursor(range);
		req.onsuccess = () => {
			const cursor = req.result;
			if (!cursor) return done();
			if (((cursor.value as StoredKey).createdAt ?? 0) < cutoff) cursor.delete();
			cursor.continue();
		};
	});
}

async function generate(): Promise<StoredKey> {
	const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
	return { privateKey: pair.privateKey, publicKey: pair.publicKey, createdAt: Date.now() };
}

function usable(value: unknown): value is StoredKey {
	const v = value as StoredKey | undefined;
	return !!v && v.privateKey instanceof CryptoKey && v.publicKey instanceof CryptoKey;
}

async function persisted(slot: string): Promise<StoredKey> {
	const db = await database();
	const existing = await transact<unknown>(db, 'readonly', (store, done) => {
		const req = store.get(slot);
		req.onsuccess = () => done(req.result);
	});
	if (usable(existing)) return existing;
	const fresh = await generate();
	return transact<StoredKey>(db, 'readwrite', (store, done) => {
		const req = store.get(slot);
		req.onsuccess = () => {
			if (usable(req.result)) {
				done(req.result);
				return;
			}
			if (req.result === undefined) store.add(fresh, slot);
			else store.put(fresh, slot);
			done(fresh);
		};
	});
}

async function keyFor(slot: string): Promise<StoredKey> {
	const kept = volatile.get(slot);
	if (kept) return kept;
	const inflight = resolving.get(slot);
	if (inflight) return inflight;
	const run = persisted(slot).catch(async (err) => {
		console.warn('dpop: key store unavailable, using a key for this session only', err);
		const key = volatile.get(slot) ?? (await generate());
		volatile.set(slot, key);
		return key;
	});
	resolving.set(slot, run);
	try {
		return await run;
	} finally {
		resolving.delete(slot);
	}
}

function validSlot(slot: unknown): slot is string {
	return typeof slot === 'string' && slot.length > 0 && slot.length <= 200;
}

export async function handleDpopProof(args: DpopProofArgs): Promise<DpopProofResponse> {
	if (!validSlot(args?.slot) || typeof args.htm !== 'string' || typeof args.htu !== 'string') {
		throw new Error('dpop: invalid proof request');
	}
	const key = await keyFor(args.slot);
	const offset = Number.isFinite(args.serverClockOffsetMs) ? (args.serverClockOffsetMs as number) : 0;
	const proof = await createProof(
		{ privateKey: key.privateKey, publicKey: key.publicKey },
		{
			htm: args.htm,
			htu: args.htu,
			iat: Math.floor((Date.now() + offset) / 1000),
			ath: typeof args.ath === 'string' && args.ath ? args.ath : undefined,
			nonce: typeof args.nonce === 'string' && args.nonce ? args.nonce : undefined
		}
	);
	return { proof };
}

export async function handleDpopAdopt(args: DpopAdoptArgs): Promise<void> {
	if (!validSlot(args?.from) || !validSlot(args.to) || args.from === args.to) return;
	await resolving.get(args.from)?.catch(() => undefined);
	const moved = volatile.get(args.from);
	volatile.delete(args.from);
	volatile.delete(args.to);
	if (moved) volatile.set(args.to, moved);
	let db: IDBDatabase;
	try {
		db = await database();
	} catch {
		return;
	}
	await transact<void>(db, 'readwrite', (store, done) => {
		const req = store.get(args.from);
		req.onsuccess = () => {
			if (usable(req.result)) {
				store.put(req.result, args.to);
				store.delete(args.from);
			}
			done();
		};
	});
}

export async function forgetDpopKey(args: DpopForgetArgs): Promise<void> {
	if (!validSlot(args?.slot)) return;
	volatile.delete(args.slot);
	if (typeof indexedDB === 'undefined') return;
	try {
		const db = await database();
		await transact<void>(db, 'readwrite', (store, done) => {
			store.delete(args.slot);
			done();
		});
	} catch (err) {
		console.warn('dpop: could not delete the key', err);
	}
}

export async function forgetAllDpopKeys(): Promise<void> {
	volatile.clear();
	if (typeof indexedDB === 'undefined') return;
	try {
		const db = await database();
		await transact<void>(db, 'readwrite', (store, done) => {
			store.clear();
			done();
		});
	} catch (err) {
		console.warn('dpop: could not clear the keys', err);
	}
}
