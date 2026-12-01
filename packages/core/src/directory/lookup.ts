import { lookupAccount } from '$core/api/accounts';
import type { AccountLookupResponse } from '$core/api/types';
import { getSeen } from './seen-idb';
import { TLOG_POLICY } from './tlog/policy';
import { tlogStateStore } from './tlog/state-idb';

async function acceptedTreeSize(): Promise<number | undefined> {
	if (!TLOG_POLICY) return undefined;
	try {
		return (await tlogStateStore.get(TLOG_POLICY.origin))?.treeSize;
	} catch {
		return undefined;
	}
}

async function pinned(email: string): Promise<{ external?: string; pq?: string }> {
	try {
		const seen = await getSeen(email.trim().toLowerCase());
		return { external: seen?.keyFingerprint.toLowerCase(), pq: seen?.pqKeyFingerprint?.toLowerCase() };
	} catch {
		return {};
	}
}

export interface LookupDirectoryOptions {
	previousKeyFingerprint?: string;
}

export async function lookupDirectory(
	email: string,
	opts: LookupDirectoryOptions = {}
): Promise<AccountLookupResponse> {
	const [since, previous] = await Promise.all([acceptedTreeSize(), pinned(email)]);
	return lookupAccount(email, since, opts.previousKeyFingerprint ?? previous.external, previous.pq);
}
