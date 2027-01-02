import { getCryptoState } from '$core/api/productKeys';
import { keystore } from '$core/keystore/keystore-client';
import type { CheckAccountHeadResponse } from '$core/keystore/protocol';
import { b64ToBytes } from '$core/keys/encode';

export type AccountHeadStatus = 'verified' | 'unconfirmed' | 'held' | 'refused';

export class AccountHeadError extends Error {
	readonly status: Exclude<AccountHeadStatus, 'verified'>;

	constructor(status: Exclude<AccountHeadStatus, 'verified'>) {
		super(`account head ${status}`);
		this.name = 'AccountHeadError';
		this.status = status;
	}
}

type HeadCheck =
	| CheckAccountHeadResponse
	| { status: 'refused'; reason: 'log'; enforced: true }
	| { status: 'superseded'; pending: boolean };

async function check(accountId: string): Promise<HeadCheck> {
	const [state, { checkLoggedHead }] = await Promise.all([getCryptoState(accountId), import('./logged-head')]);
	const logged = await checkLoggedHead(accountId, state);
	if (logged === 'superseded') return { status: 'superseded', pending: !!state.pendingHead };
	if (logged === 'refused') return { status: 'refused', reason: 'log', enforced: true };
	const { head } = state;
	return keystore.checkAccountHead({
		accountId,
		head: head?.version === 2 ? { raw: b64ToBytes(head.head), mac: b64ToBytes(head.mac) } : null,
		logged: logged === 'verified'
	});
}

async function settleReplacement(accountId: string): Promise<boolean> {
	const migrations = await import('./credential-migration');
	return migrations.settleReplacement(accountId);
}

function mayBeOutdated(result: HeadCheck): boolean {
	return (
		result.status === 'superseded' ||
		(result.status === 'refused' && (result.reason === 'rollback' || result.reason === 'missing'))
	);
}

export async function checkAccountHead(accountId: string): Promise<AccountHeadStatus> {
	try {
		let result = await check(accountId);
		if (mayBeOutdated(result)) result = await check(accountId);
		if (result.status === 'refused' && result.reason !== 'log' && (await settleReplacement(accountId))) result = await check(accountId);
		if (result.status === 'superseded') return result.pending ? 'held' : 'refused';
		if (result.status !== 'refused') return result.status;
		console.warn('account head refused', result.reason);
		return result.enforced ? 'refused' : 'held';
	} catch (err) {
		console.warn('account head could not be checked', err);
		return 'held';
	}
}
