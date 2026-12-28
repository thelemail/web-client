import { openDatabase } from '../idb-open';
import { mergeMarks, NO_MARKS, PolicyFailure, requireAtLeast, type Marks } from './state';

export interface HeldChain {
	rootVersion: number;
	root: Uint8Array;
	timestamp: Uint8Array;
	snapshot: Uint8Array;
	targets: Uint8Array;
	document: Uint8Array;
	marks: Marks;
}

export interface PolicyRecord {
	domain: string;
	marks: Marks;
	roots: Record<string, Uint8Array>;
	accepted: HeldChain | null;
}

export interface PolicyStore {
	read(): Promise<PolicyRecord | null>;
	advance(next: PolicyRecord): Promise<PolicyRecord>;
	reset(): Promise<void>;
	exclusive<T>(fn: () => Promise<T>): Promise<T>;
}

const DB_NAME = 'thelemail-crypto-policy';
const DB_VERSION = 1;
const STATE = 'state';
const KEY = 'policy';
const LOCK = 'thelemail-crypto-policy';

function isMarks(value: unknown): value is Marks {
	if (value === null || typeof value !== 'object') return false;
	return Object.entries(NO_MARKS).every(([name, zero]) => {
		const mark = (value as Record<string, unknown>)[name];
		return typeof zero === 'string' ? typeof mark === 'string' : Number.isSafeInteger(mark) && (mark as number) >= 0;
	});
}

function repaired(value: unknown): PolicyRecord | null {
	if (value === null || typeof value !== 'object') return null;
	const { domain, marks, roots, accepted } = value as Partial<PolicyRecord>;
	if (typeof domain !== 'string') return null;
	return {
		domain,
		marks: isMarks(marks) ? marks : { ...NO_MARKS },
		roots: roots && typeof roots === 'object' ? roots : {},
		accepted: accepted && typeof accepted === 'object' && isMarks(accepted.marks) ? accepted : null
	};
}

function isBehind(next: Marks, held: Marks): boolean {
	if (next.root !== held.root) return next.root < held.root;
	try {
		requireAtLeast(next, held);
		return false;
	} catch {
		return true;
	}
}

export function advanceRecord(held: PolicyRecord | null, next: PolicyRecord): PolicyRecord {
	if (!held) return next;
	if (held.domain !== next.domain) {
		throw new PolicyFailure('policy_trust_reset_required', 'this build trusts another policy root');
	}
	const keepHeld = held.accepted && (!next.accepted || isBehind(next.accepted.marks, held.accepted.marks));
	return {
		domain: next.domain,
		marks: mergeMarks(held.marks, next.marks),
		roots: { ...held.roots, ...next.roots },
		accepted: keepHeld ? held.accepted : next.accepted
	};
}

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
	opening ??= openDatabase(DB_NAME, DB_VERSION, (db) => db.createObjectStore(STATE)).then(
		(db) => {
			const forget = () => {
				opening = null;
			};
			db.onclose = forget;
			db.onversionchange = () => {
				db.close();
				forget();
			};
			return db;
		},
		(e: unknown) => {
			opening = null;
			throw e;
		}
	);
	return opening;
}

async function replace(change: (held: PolicyRecord | null) => PolicyRecord | null): Promise<PolicyRecord | null> {
	const tx = (await openDb()).transaction(STATE, 'readwrite', { durability: 'strict' });
	return new Promise((resolve, reject) => {
		let next: PolicyRecord | null = null;
		let refused: unknown = null;
		tx.oncomplete = () => resolve(next);
		tx.onabort = () => reject(refused ?? tx.error ?? new Error('policy transaction aborted'));
		const store = tx.objectStore(STATE);
		const req = store.get(KEY);
		req.onsuccess = () => {
			try {
				next = change(repaired(req.result));
			} catch (e) {
				refused = e;
				tx.abort();
				return;
			}
			if (next) store.put(next, KEY);
			else store.delete(KEY);
		};
	});
}

export const policyStore: PolicyStore = {
	async read() {
		const db = await openDb();
		return new Promise((resolve, reject) => {
			const req = db.transaction(STATE, 'readonly').objectStore(STATE).get(KEY);
			req.onsuccess = () => resolve(repaired(req.result));
			req.onerror = () => reject(req.error);
		});
	},
	advance: async (next) => (await replace((held) => advanceRecord(held, next)))!,
	reset: async () => void (await replace(() => null)),
	exclusive: (fn) => (navigator.locks ? navigator.locks.request(LOCK, fn) : fn())
};
