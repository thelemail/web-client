import { loginIdentifier } from '$core/auth/login-identifier';
import { keystore } from '$core/keystore/keystore-client';
import { bootstrap } from '$core/producthandoff/api';
import { safeRoute, startHandoff } from '$core/producthandoff/begin';
import { accounts } from '$core/stores/accounts.svelte';
import { auth } from '$core/stores/session.svelte';

function sameAddress(a: string, b: string): boolean {
	return loginIdentifier(a).toLowerCase() === loginIdentifier(b).toLowerCase();
}

export async function mailOnlyAccountId(target: { slot?: number | null; identifier?: string }): Promise<string | null> {
	await accounts.load();
	const record =
		typeof target.slot === 'number' && !Number.isNaN(target.slot)
			? accounts.bySlot(target.slot)
			: target.identifier
				? (accounts.list.find((r) => sameAddress(r.email, target.identifier ?? '')) ?? null)
				: null;
	if (!record) return null;
	const status = await keystore.status();
	return status.accounts.some((a) => a.accountId === record.accountId && a.mailOnly) ? record.accountId : null;
}

export async function unlockAtAuth(accountId: string, redirect: string | null, freshAuth = false): Promise<never> {
	const status = await keystore.status();
	const remember = status.accounts.find((a) => a.accountId === accountId)?.hasPersistent ?? false;
	await startHandoff({
		expectedAccountId: accountId,
		route: safeRoute(redirect),
		remember,
		existingSessionId: auth.sessionIdFor(accountId),
		hint: accounts.byId(accountId)?.email || null,
		...(freshAuth ? { freshAuth: true } : {})
	});
	return new Promise<never>(() => {});
}

let movedToAuth: boolean | null = null;

export async function signInMovedToAuth(): Promise<boolean> {
	try {
		movedToAuth = (await bootstrap()).signInAtAuth === true;
		return movedToAuth;
	} catch {
		return false;
	}
}

export function signInMovedToAuthKnown(): boolean {
	return movedToAuth === true;
}

export async function recoverAtAuth(hint: string | null): Promise<never> {
	await startHandoff({ expectedAccountId: null, route: '/', remember: false, hint, intent: 'recover' });
	return new Promise<never>(() => {});
}

export async function signInAtAuth(redirect: string | null, hint: string | null = null): Promise<never> {
	await startHandoff({ expectedAccountId: null, route: safeRoute(redirect), remember: false, hint });
	return new Promise<never>(() => {});
}

export async function confirmAtAuth(accountId: string): Promise<boolean> {
	try {
		await unlockAtAuth(accountId, window.location.pathname + window.location.search, true);
	} catch (err) {
		console.warn('custody: could not open the account origin', err);
	}
	return false;
}
