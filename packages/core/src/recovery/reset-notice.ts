const KEY = 'thelemail:password-reset';

export function markPasswordReset(accountId: string): void {
	try {
		sessionStorage.setItem(KEY, accountId);
	} catch (err) {
		console.warn('recovery: the password reset was not noted', err);
	}
}

export function clearPasswordReset(): void {
	try {
		sessionStorage.removeItem(KEY);
	} catch (err) {
		console.warn('recovery: the password reset note was not cleared', err);
	}
}

export function passwordResetNoted(accountId?: string): boolean {
	try {
		const noted = sessionStorage.getItem(KEY);
		return accountId === undefined ? noted !== null : noted === accountId;
	} catch {
		return false;
	}
}
