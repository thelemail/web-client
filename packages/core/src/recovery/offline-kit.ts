import { ApiCallError } from '$core/api/types';
import {
	getRecoveryKit,
	getRecoveryKitPackage,
	getRecoveryKitSources,
	markRecoveryKitChecked,
	putRecoveryKitPackage,
	reserveRecoveryKit,
	type PreparedKitWrapper,
	type RecoveryKitPackage,
	type RecoveryKitStatus
} from '$core/api/recoveryKits';
import { keystore } from '$core/keystore/keystore-client';
import { b64decode, b64encode } from '$core/keystore/productkeys/encoding';
import type { RecoveryKitRefusal, RecoveryKitSummary } from '$core/keystore/protocol';

export type OfflineKitState = 'none' | 'phrase' | 'offline' | 'unchecked' | 'checked' | 'refresh' | 'replace';

export class OfflineKitError extends Error {
	constructor(readonly code: RecoveryKitRefusal['code'] | 'other-file' | 'older-file' | 'missing') {
		super(`offline kit: ${code}`);
		this.name = 'OfflineKitError';
	}
}

export interface PreparedKit {
	pkg: Uint8Array;
	words: string[];
	summary: RecoveryKitSummary;
}

function accepted<T extends { ok: true }>(res: T | RecoveryKitRefusal): T {
	if (res.ok) return res;
	console.warn('offline kit refused', res.code, res.message);
	throw new OfflineKitError(res.code);
}

export function kitState(s: RecoveryKitStatus, recoveryEnabled: boolean): OfflineKitState {
	if (!s.latest) return recoveryEnabled ? 'phrase' : 'none';
	if (s.replaceDue) return 'replace';
	if (!s.online) return 'offline';
	if (s.checked?.kitId !== s.latest.kitId) return 'unchecked';
	return s.latest.checkedAt && !s.refreshDue ? 'checked' : 'refresh';
}

export const kitFilename = (kitId: string, revision: number) => `thelemail-offline-kit-${kitId.slice(0, 8)}-${revision}.json`;

export async function prepareKit(accountId: string, words?: string[], origin = location.origin): Promise<PreparedKit> {
	const { pkg, phrase, summary } = accepted(await keystore.createRecoveryKit({ accountId, origin, phrase: words?.join(' '), sources: await getRecoveryKitSources(accountId) }));
	return { pkg, words: phrase.split(' '), summary };
}

export async function storeKit(accountId: string, kit: PreparedKit): Promise<RecoveryKitPackage> {
	try {
		return await putKit(accountId, kit);
	} catch (err) {
		if (!(err instanceof ApiCallError && err.envelope?.error?.code === 'crypto_state_stale')) throw err;
		return putKit(accountId, await prepareKit(accountId, kit.words));
	}
}

async function putKit(accountId: string, kit: PreparedKit): Promise<RecoveryKitPackage> {
	const { kitId, snapshotRevision, sha256 } = kit.summary;
	await reserveRecoveryKit(accountId, kitId, sha256);
	return putRecoveryKitPackage(accountId, kitId, snapshotRevision, kit.pkg);
}

export async function latestKit(accountId: string): Promise<{ stored: RecoveryKitPackage; pkg: Uint8Array }> {
	await refreshKitIfDue(accountId);
	const { latest } = await getRecoveryKit(accountId);
	if (!latest) throw new OfflineKitError('missing');
	return { stored: latest, pkg: await downloadKit(accountId, latest) };
}

async function downloadKit(accountId: string, stored: RecoveryKitPackage): Promise<Uint8Array> {
	const pkg = await getRecoveryKitPackage(accountId, stored.kitId, stored.snapshotRevision);
	const { summary } = accepted(await keystore.checkRecoveryKit({ accountId, pkg }));
	requireStored(summary, stored);
	return pkg;
}

function requireStored(summary: RecoveryKitSummary, stored: RecoveryKitPackage): void {
	if (summary.kitId !== stored.kitId) throw new OfflineKitError('other-file');
	if (summary.snapshotRevision < stored.snapshotRevision) throw new OfflineKitError('older-file');
	if (b64encode(summary.sha256) !== stored.sha256) throw new OfflineKitError('other-file');
}

export async function confirmSavedFile(accountId: string, stored: RecoveryKitPackage, saved: Uint8Array): Promise<void> {
	const { summary } = accepted(await keystore.checkRecoveryKit({ accountId, pkg: saved }));
	requireStored(summary, stored);
	await markRecoveryKitChecked(accountId, stored.kitId, stored.snapshotRevision, summary.sha256);
}

const refreshing = new Map<string, Promise<boolean>>();

export function refreshKitIfDue(accountId: string): Promise<boolean> {
	let run = refreshing.get(accountId);
	if (!run) {
		run = refresh(accountId).finally(() => refreshing.delete(accountId));
		refreshing.set(accountId, run);
	}
	return run;
}

async function finishPrepared(accountId: string, { kitId, wrapper }: PreparedKitWrapper): Promise<boolean> {
	const sources = await getRecoveryKitSources(accountId);
	const { pkg, summary } = accepted(await keystore.assembleRecoveryKit({ accountId, wrapper: b64decode(wrapper), sources }));
	if (summary.kitId !== kitId) throw new OfflineKitError('other-file');
	await putRecoveryKitPackage(accountId, kitId, summary.snapshotRevision, pkg);
	return true;
}

export async function checkWords(accountId: string, words: string[]): Promise<boolean> {
	const { pkg } = await latestKit(accountId);
	const res = await keystore.openRecoveryKit({ pkg, phrase: words.join(' ') });
	if (res.ok) return true;
	if (res.code === 'phrase' || res.code === 'decrypt') return false;
	throw new OfflineKitError(res.code);
}

async function refresh(accountId: string): Promise<boolean> {
	const { latest, prepared, refreshDue, replaceDue } = await getRecoveryKit(accountId);
	if (prepared) return finishPrepared(accountId, prepared);
	if (!latest || !refreshDue || replaceDue) return false;
	const [previous, sources] = await Promise.all([
		getRecoveryKitPackage(accountId, latest.kitId, latest.snapshotRevision),
		getRecoveryKitSources(accountId)
	]);
	const { pkg, summary } = accepted(await keystore.refreshRecoveryKit({ accountId, previous, sources }));
	await putRecoveryKitPackage(accountId, summary.kitId, summary.snapshotRevision, pkg);
	return true;
}
