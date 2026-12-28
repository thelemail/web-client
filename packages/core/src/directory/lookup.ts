import { lookupAccount } from '$core/api/accounts';
import type { AccountLookupResponse } from '$core/api/types';

export interface LookupDirectoryOptions {
	previousKeyFingerprint?: string;
}

export async function lookupDirectory(
	email: string,
	opts: LookupDirectoryOptions = {}
): Promise<AccountLookupResponse> {
	return lookupAccount(email, opts.previousKeyFingerprint);
}
