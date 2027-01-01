const key = (accountId: string) => `thelemail:recovery-deferred:${accountId}`;

export function deferRecovery(accountId: string): void {
	try {
		sessionStorage.setItem(key(accountId), '1');
	} catch (err) {
		console.warn('recovery: the deferral was not stored', err);
	}
}

export function clearRecoveryDeferral(accountId: string): void {
	try {
		sessionStorage.removeItem(key(accountId));
	} catch (err) {
		console.warn('recovery: the deferral was not cleared', err);
	}
}

export function recoveryDeferred(accountId: string): boolean {
	try {
		return sessionStorage.getItem(key(accountId)) !== null;
	} catch {
		return false;
	}
}
