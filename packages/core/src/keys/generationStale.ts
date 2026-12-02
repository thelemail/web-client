import { ApiCallError } from '$core/api/types';
import { forgetSenderKeys } from '$core/mail/senderKeyCache';
import { accountKeys } from '$core/stores/accountKeys.svelte';

export function isGenerationStale(e: unknown): boolean {
	return e instanceof ApiCallError && e.envelope?.error?.code === 'crypto_generation_stale';
}

export async function refreshOwnKeys(accountId: string): Promise<void> {
	forgetSenderKeys(accountId);
	await accountKeys.load(accountId);
}

export async function withFreshKeys<T>(accountId: string, op: () => Promise<T>): Promise<T> {
	try {
		return await op();
	} catch (e) {
		if (!isGenerationStale(e)) throw e;
		await refreshOwnKeys(accountId);
		return op();
	}
}
