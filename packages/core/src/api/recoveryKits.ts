import { b64encode } from '$core/keystore/productkeys/encoding';
import { apiBlobFetch, apiFetch, apiRawFetch } from './client';

export interface RecoveryKitPackage {
	kitId: string;
	snapshotRevision: number;
	stateRevision: number;
	sha256: string;
	sizeBytes: number;
	capturedAt: string;
	checkedAt: string | null;
}

export interface PreparedKitWrapper {
	kitId: string;
	wrapper: string;
	createdAt: string;
}

export interface RecoveryKitStatus {
	available: boolean;
	online: boolean;
	kitId: string | null;
	createdAt: string | null;
	prepared?: PreparedKitWrapper;
	latest: RecoveryKitPackage | null;
	checked: RecoveryKitPackage | null;
	refreshDue: boolean;
	replaceDue: boolean;
	managedCopies: number;
}

const BASE = '/v1/me/recovery-kits';
const packagePath = (kitId: string, revision: number) => `${BASE}/${kitId}/packages/${revision}`;

export function getRecoveryKit(accountId: string): Promise<RecoveryKitStatus> {
	return apiFetch(BASE, { accountId });
}

export function getRecoveryKitSources(accountId: string): Promise<unknown> {
	return apiFetch(`${BASE}/sources`, { accountId });
}

export function reserveRecoveryKit(accountId: string, kitId: string, packageSha256: Uint8Array): Promise<void> {
	return apiFetch(BASE, { method: 'POST', body: { kitId, packageSha256: b64encode(packageSha256) }, accountId });
}

export function removeRecoveryKit(accountId: string): Promise<void> {
	return apiFetch(BASE, { method: 'DELETE', accountId });
}

export async function putRecoveryKitPackage(accountId: string, kitId: string, revision: number, pkg: Uint8Array): Promise<RecoveryKitPackage> {
	const resp = await apiRawFetch(
		packagePath(kitId, revision),
		{ method: 'PUT', body: new Blob([pkg as BlobPart]), contentType: 'application/octet-stream' },
		{ accountId }
	);
	return resp.json();
}

export async function getRecoveryKitPackage(accountId: string, kitId: string, revision: number): Promise<Uint8Array> {
	const resp = await apiBlobFetch(packagePath(kitId, revision), { accountId });
	return new Uint8Array(await resp.arrayBuffer());
}

export function markRecoveryKitChecked(accountId: string, kitId: string, revision: number, sha256: Uint8Array): Promise<void> {
	return apiFetch(`${packagePath(kitId, revision)}/checked`, { method: 'POST', body: { sha256: b64encode(sha256) }, accountId });
}
