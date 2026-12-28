import { apiFetch } from './client';
import type { AccountLookupResponse, DirectoryLogRecordsResponse, ResolveAvatarsResponse } from './types';

export function lookupAccount(
	email: string,
	previousKeyFingerprint?: string,
	previousPqKeyFingerprint?: string
): Promise<AccountLookupResponse> {
	const body: { email: string; previousKeyFingerprint?: string; previousPqKeyFingerprint?: string } = { email };
	if (previousKeyFingerprint) body.previousKeyFingerprint = previousKeyFingerprint.toLowerCase();
	if (previousPqKeyFingerprint) body.previousPqKeyFingerprint = previousPqKeyFingerprint.toLowerCase();
	return apiFetch<AccountLookupResponse>('/v1/accounts/lookup', { method: 'POST', body });
}

export function lookupLogRecords(
	label: { email: string } | { accountId: string; product: string }
): Promise<DirectoryLogRecordsResponse> {
	return apiFetch<DirectoryLogRecordsResponse>('/v1/accounts/lookup/records', { method: 'POST', body: label });
}

export function resolveAvatars(addresses: string[]): Promise<ResolveAvatarsResponse> {
	return apiFetch<ResolveAvatarsResponse>('/v1/accounts/avatars', {
		method: 'POST',
		body: { addresses }
	});
}
