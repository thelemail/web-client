import { fail } from '../productkeys/errors';
import type { HeadCandidate, HeadMark } from '../productkeys/headMark';
import { checkHeadMark } from '../productkeys/headMark';

const DB_NAME = 'thelemail-head-marks';
const DB_VERSION = 1;
const MARKS = 'marks';

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	if (opening) return opening;
	opening = new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			req.result.createObjectStore(MARKS, { keyPath: 'accountId' });
		};
		req.onsuccess = () => {
			const db = req.result;
			db.onversionchange = () => {
				db.close();
				opening = null;
			};
			db.onclose = () => {
				opening = null;
			};
			resolve(db);
		};
		req.onerror = () => {
			opening = null;
			reject(req.error);
		};
		req.onblocked = () => {
			opening = null;
			reject(new Error('head mark store upgrade blocked'));
		};
	});
	return opening;
}

export async function getHeadMark(accountId: string): Promise<HeadMark | null> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const req = db.transaction(MARKS, 'readonly').objectStore(MARKS).get(accountId);
		req.onsuccess = () => resolve((req.result as HeadMark | undefined) ?? null);
		req.onerror = () => reject(req.error);
	});
}

export async function requireNoHeadMark(accountId: string): Promise<void> {
	if (await getHeadMark(accountId)) fail('missing', 'an accepted account head is gone');
}

export async function advanceHeadMark(next: HeadCandidate): Promise<void> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(MARKS, 'readwrite', { durability: 'strict' });
		const store = tx.objectStore(MARKS);
		let refused: unknown = null;
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(refused ?? tx.error);
		tx.onabort = () => reject(refused ?? tx.error ?? new Error('head mark transaction aborted'));
		const req = store.get(next.mark.accountId);
		req.onsuccess = () => {
			const accepted = req.result as HeadMark | undefined;
			try {
				if (accepted) checkHeadMark(accepted, next);
			} catch (err) {
				refused = err;
				tx.abort();
				return;
			}
			const kept = accepted?.authorityKeyId === next.mark.authorityKeyId ? accepted.authorityKey : undefined;
			store.put({ ...next.mark, ...(next.mark.authorityKey || !kept ? {} : { authorityKey: kept }) });
		};
	});
}
