import { isAuthOrigin } from '$core/products';

export async function requireAccountHead(accountId: string): Promise<void> {
	if (!isAuthOrigin) return;
	const { AccountHeadError, checkAccountHead } = await import('$core/auth/account-head');
	const status = await checkAccountHead(accountId);
	if (status !== 'verified') throw new AccountHeadError(status);
}
