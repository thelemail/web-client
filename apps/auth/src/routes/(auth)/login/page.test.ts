import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => undefined) }));
vi.mock('$app/navigation', () => nav);
const login = vi.hoisted(() => ({ afterSignIn: null as ((slot: number) => Promise<unknown>) | null }));
vi.mock('$core/auth/LoginFlow.svelte', () => ({
	default: (_: unknown, props: { afterSignIn: (slot: number) => Promise<unknown> }) => {
		login.afterSignIn = props.afterSignIn;
	}
}));
vi.mock('$core/auth/storage-persistence', () => ({ requestPersistence: vi.fn(async () => undefined) }));
vi.mock('$core/stores/session.svelte', () => ({ auth: { recoveryEnabled: false } }));
vi.mock('$core/stores/accounts.svelte', () => ({ accounts: { bySlot: (slot: number) => ({ accountId: `acct-${slot}`, slot }) } }));

import { deferRecovery, recoveryDeferred } from '$core/recovery/deferral';
import Page from './+page.svelte';

beforeEach(() => {
	sessionStorage.clear();
	nav.goto.mockClear();
});

afterEach(() => cleanup());

it('asks for recovery again after a new sign-in in the same tab', async () => {
	sessionStorage.setItem('thelemail-authorize', '#request=x');
	deferRecovery('acct-1');
	deferRecovery('acct-2');
	render(Page);
	await login.afterSignIn!(1);
	expect(recoveryDeferred('acct-1')).toBe(false);
	expect(recoveryDeferred('acct-2')).toBe(true);
	expect(nav.goto).toHaveBeenCalledWith('/authorize');
});
