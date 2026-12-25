import { getCryptoState } from '$core/api/productKeys';
import { keystore } from '$core/keystore/keystore-client';
import type { CheckAccountHeadResponse } from '$core/keystore/protocol';
import { b64decode } from '$core/keystore/productkeys/encoding';
import { isAuthOrigin } from '$core/products';
import { m } from '$paraglide/messages.js';

export type AccountHeadStatus = 'verified' | 'held' | 'refused';

export class AccountHeadError extends Error {
	readonly status: Exclude<AccountHeadStatus, 'verified'>;

	constructor(status: Exclude<AccountHeadStatus, 'verified'>) {
		super(`account head ${status}`);
		this.name = 'AccountHeadError';
		this.status = status;
	}
}

async function check(accountId: string): Promise<CheckAccountHeadResponse> {
	const { head } = await getCryptoState(accountId);
	return keystore.checkAccountHead({
		accountId,
		head: head?.version === 2 ? { raw: b64decode(head.head), mac: b64decode(head.mac) } : null
	});
}

export async function checkAccountHead(accountId: string): Promise<AccountHeadStatus> {
	try {
		let result = await check(accountId);
		if (result.status === 'refused' && (result.reason === 'rollback' || result.reason === 'missing')) result = await check(accountId);
		if (result.status !== 'refused') return result.status;
		console.warn('account head refused', result.reason);
		return result.enforced ? 'refused' : 'held';
	} catch (err) {
		console.warn('account head could not be checked', err);
		return 'held';
	}
}

export async function requireAccountHead(accountId: string): Promise<void> {
	if (!isAuthOrigin) return;
	const status = await checkAccountHead(accountId);
	if (status !== 'verified') throw new AccountHeadError(status);
}

export function accountHeadMessage(err: unknown): string | null {
	if (!(err instanceof AccountHeadError)) return null;
	return err.status === 'refused' ? m.account_head_refused_body() : m.account_head_held();
}
