import { openDb, DIRECTORY_SEEN_STORE } from '$core/idb';
import type { MailIdentityMark } from './mailIdentity';

export interface SeenRecord {
	address: string;
	version: number;
	keyFingerprint: string;
	pqKeyFingerprint?: string;
	accountId?: string;
	firstSeenAt: number;
	lastSeenAt: number;
	mailIdentity?: MailIdentityMark;
}

export async function getSeen(address: string): Promise<SeenRecord | null> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(DIRECTORY_SEEN_STORE, 'readonly');
		const req = tx.objectStore(DIRECTORY_SEEN_STORE).get(address);
		req.onsuccess = () => resolve((req.result as SeenRecord) ?? null);
		req.onerror = () => reject(req.error);
	});
}

export async function upsertSeen(record: SeenRecord): Promise<void> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(DIRECTORY_SEEN_STORE, 'readwrite');
		const req = tx.objectStore(DIRECTORY_SEEN_STORE).put(record);
		req.onsuccess = () => resolve();
		req.onerror = () => reject(req.error);
	});
}

export async function ownPostQuantumSeen(accountId: string): Promise<boolean> {
	const prefix = `own:${accountId}:`;
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(DIRECTORY_SEEN_STORE, 'readonly');
		const req = tx.objectStore(DIRECTORY_SEEN_STORE).openCursor(IDBKeyRange.bound(prefix, `${prefix}￿`));
		req.onsuccess = () => {
			const cursor = req.result;
			if (!cursor) return resolve(false);
			if ((cursor.value as SeenRecord).pqKeyFingerprint) return resolve(true);
			cursor.continue();
		};
		req.onerror = () => reject(req.error);
	});
}
