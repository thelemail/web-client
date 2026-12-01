import { openDb, VAULT_STORE, ACCOUNTS_STORE } from '$core/idb';

export interface VaultRecord {
	accountId: string;
	email: string;
	authScheme: 'srp_v1' | 'opaque_v1';
	srpSalt?: string;
	keySalt?: string;
	wrappedMasterKey?: string;
	masterKeyId?: string;
	opaqueParamsVersion?: number;
	armoredEncryptedPrivateKey: string;
	accountKeys?: StoredAccountKey[];
	keyVersion?: number;
	pqKeys?: StoredAccountKey[];
	updatedAt: number;
	wrappedPrivateKey?: Uint8Array;
	wrapIv?: Uint8Array;
	localHalfKey?: CryptoKey;
	localHalfHolder?: 'page';
	wrapPayloadVersion?: 1 | 2 | 3 | 4;
}

export interface StoredAccountKey {
	keyVersion: number;
	fingerprintHex: string;
	armoredEncryptedPrivateKey: string;
	provisional?: boolean;
}

export interface AccountSlotRecord {
	accountId: string;
	slot: number;
	email: string;
	addedAt: number;
	lastActiveAt: number;
	sessionOrigin?: 'host';
	sessionId?: string;
}

function vaultTxn(mode: IDBTransactionMode): Promise<IDBObjectStore> {
	return openDb().then((db) => db.transaction(VAULT_STORE, mode).objectStore(VAULT_STORE));
}

function accountsTxn(mode: IDBTransactionMode): Promise<IDBObjectStore> {
	return openDb().then((db) => db.transaction(ACCOUNTS_STORE, mode).objectStore(ACCOUNTS_STORE));
}

function reqAsPromise<T>(req: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

export async function getVault(accountId: string): Promise<VaultRecord | null> {
	const store = await vaultTxn('readonly');
	const v = await reqAsPromise(store.get(accountId));
	return (v as VaultRecord | undefined) ?? null;
}

export async function getAllVaults(): Promise<VaultRecord[]> {
	const store = await vaultTxn('readonly');
	const all = await reqAsPromise(store.getAll());
	return (all ?? []) as VaultRecord[];
}

export async function putVault(v: VaultRecord): Promise<void> {
	const store = await vaultTxn('readwrite');
	await reqAsPromise(store.put(v));
}

export async function deleteVault(accountId: string): Promise<void> {
	const store = await vaultTxn('readwrite');
	await reqAsPromise(store.delete(accountId));
}

export async function clearAllVaults(): Promise<void> {
	const store = await vaultTxn('readwrite');
	await reqAsPromise(store.clear());
}

export async function getAllAccountSlots(): Promise<AccountSlotRecord[]> {
	const store = await accountsTxn('readonly');
	const all = await reqAsPromise(store.getAll());
	return (all ?? []) as AccountSlotRecord[];
}

export async function putAccountSlot(rec: AccountSlotRecord): Promise<void> {
	const store = await accountsTxn('readwrite');
	await reqAsPromise(store.put(rec));
}

export async function replaceAccountSlots(records: AccountSlotRecord[]): Promise<void> {
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(ACCOUNTS_STORE, 'readwrite');
		const store = tx.objectStore(ACCOUNTS_STORE);
		store.clear();
		for (const r of records) store.put(r);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
	});
}

export async function deleteAccountSlot(accountId: string): Promise<void> {
	const store = await accountsTxn('readwrite');
	await reqAsPromise(store.delete(accountId));
}

export async function clearAllAccountSlots(): Promise<void> {
	const store = await accountsTxn('readwrite');
	await reqAsPromise(store.clear());
}
