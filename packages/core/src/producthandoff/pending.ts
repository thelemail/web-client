import { accountStartUrl } from '$core/products';
import { decodeSlots, type SlotMap } from './slots';

const PENDING_KEY = 'thelemail-authorize';
const LOGIN_TRIED_KEY = 'thelemail-authorize-login';
const ROUTE_KEY = 'thelemail-authorize-route';
const ACCOUNT_KEY = 'thelemail-authorize-account';
const TARGET_KEY = 'thelemail-authorize-target';
const RECOVER_TRIED_KEY = 'thelemail-recover-start';

export type AuthorizeIntent = 'register' | 'recover';

const REGISTER_KEYS = ['plan', 'billing', 'src'] as const;

export function registerParams(query: string | null | undefined): string | null {
	if (!query) return null;
	const from = new URLSearchParams(query.replace(/^[?#]/, ''));
	const kept = new URLSearchParams();
	for (const key of REGISTER_KEYS) {
		const value = from.get(key);
		if (value && /^[a-z0-9_-]{1,32}$/i.test(value)) kept.set(key, value);
	}
	const out = kept.toString();
	return out === '' ? null : out;
}

export function takeAuthorizeFragment(): string | null {
	const w = window as unknown as { __thelemailAuthorize?: string };
	const fresh = w.__thelemailAuthorize;
	delete w.__thelemailAuthorize;
	if (fresh) {
		sessionStorage.setItem(PENDING_KEY, fresh);
		sessionStorage.removeItem(ACCOUNT_KEY);
		sessionStorage.removeItem(TARGET_KEY);
		sessionStorage.removeItem(RECOVER_TRIED_KEY);
		return fresh;
	}
	return sessionStorage.getItem(PENDING_KEY);
}

export function addressHint(value: string | null): string | null {
	return value && value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value) ? value : null;
}

export function authorizeHint(fragment: string | null): string | null {
	if (!fragment) return null;
	return addressHint(new URLSearchParams(fragment.replace(/^#/, '')).get('hint'));
}

export function parseIntent(value: string | null): AuthorizeIntent | null {
	return value === 'register' || value === 'recover' ? value : null;
}

export function authorizeIntent(fragment: string | null): AuthorizeIntent | null {
	if (!fragment) return null;
	return parseIntent(new URLSearchParams(fragment.replace(/^#/, '')).get('intent'));
}

export function authorizeSlots(fragment: string | null): SlotMap | null {
	if (!fragment) return null;
	return decodeSlots(new URLSearchParams(fragment.replace(/^#/, '')).get('slots'));
}

export function pendingProductSlots(): SlotMap | null {
	return authorizeSlots(sessionStorage.getItem(PENDING_KEY));
}

export function hasPendingAuthorize(): boolean {
	return sessionStorage.getItem(PENDING_KEY) !== null;
}

export function clearPendingAuthorize(): void {
	sessionStorage.removeItem(PENDING_KEY);
	sessionStorage.removeItem(LOGIN_TRIED_KEY);
	sessionStorage.removeItem(ROUTE_KEY);
	sessionStorage.removeItem(TARGET_KEY);
	sessionStorage.removeItem(ACCOUNT_KEY);
}

export function authorizeRegisterQuery(fragment: string | null): string {
	if (!fragment) return '';
	const raw = new URLSearchParams(fragment.replace(/^#/, '')).get('register');
	const register = registerParams(raw);
	return register ? `?${register}` : '';
}

export function setAuthorizeRoute(route: string): void {
	sessionStorage.setItem(ROUTE_KEY, route);
}

export function authorizeRoute(): string | null {
	return sessionStorage.getItem(ROUTE_KEY);
}

export function setAuthorizeAccount(accountId: string): void {
	sessionStorage.setItem(ACCOUNT_KEY, accountId);
}

export function authorizeAccount(): string | null {
	return sessionStorage.getItem(ACCOUNT_KEY);
}

export function setAuthorizeTarget(origin: string, email: string): void {
	sessionStorage.setItem(TARGET_KEY, JSON.stringify([origin, email]));
}

export function otherAccountUrl(email: string): string | null {
	const raw = sessionStorage.getItem(TARGET_KEY);
	if (!raw) return null;
	const [origin, expected] = JSON.parse(raw) as [string, string];
	return expected.toLowerCase() === email.toLowerCase() ? null : accountStartUrl(origin, { hint: email });
}

export function takeRecoverTried(): boolean {
	const tried = sessionStorage.getItem(RECOVER_TRIED_KEY) !== null;
	if (tried) sessionStorage.removeItem(RECOVER_TRIED_KEY);
	else sessionStorage.setItem(RECOVER_TRIED_KEY, '1');
	return tried;
}

export function markLoginTried(requestId: string): void {
	sessionStorage.setItem(LOGIN_TRIED_KEY, requestId);
}

export function loginTried(requestId: string): boolean {
	return sessionStorage.getItem(LOGIN_TRIED_KEY) === requestId;
}
