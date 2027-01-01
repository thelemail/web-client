import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { m } from '$paraglide/messages.js';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => undefined) }));
vi.mock('$app/navigation', () => nav);
vi.mock('$core/auth/advance', () => ({ advance: (change: () => void) => change() }));
vi.mock('$core/stores/accounts.svelte', () => ({ accounts: { list: [] } }));
const auth = vi.hoisted(() => ({ email: 'nora@thelemail.test', markRecoveryEnabled: vi.fn(), loadProfile: vi.fn(), logoutAccount: vi.fn() }));
vi.mock('$core/stores/session.svelte', () => ({ auth }));
const migration = vi.hoisted(() => ({ enrollRecovery: vi.fn(), resumeCredentialMigration: vi.fn(async () => null), CredentialMigrationError: class extends Error {} }));
vi.mock('$core/auth/credential-migration', () => migration);
const keys = vi.hoisted(() => ({ ensureConverted: vi.fn(async () => true) }));
vi.mock('$core/auth/product-keys', () => keys);
const kits = vi.hoisted(() => ({
	words: 'able baker cabin dance eager fabric gadget habit icon jacket kangaroo label machine naive oak paddle quality rabbit sad table ugly vacant wage yard'.split(' '),
	prepareKit: vi.fn(),
	storeKit: vi.fn(async () => ({ kitId: 'kit' })),
	latestKit: vi.fn(),
	OfflineKitError: class extends Error {}
}));
vi.mock('$core/recovery/offline-kit', () => kits);

import RecoveryStart from '$core/recovery/RecoveryStart.svelte';
import { recoveryDeferred } from '$core/recovery/deferral';

const ACCOUNT = 'acct-named';
const later = () => screen.queryByRole('button', { name: m.recovery_start_file_later() });
const button = (name: string) => screen.findByRole('button', { name });

beforeEach(() => {
	sessionStorage.clear();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	nav.goto.mockClear();
	migration.enrollRecovery.mockReset();
	kits.prepareKit.mockReset().mockResolvedValue({ pkg: new Uint8Array(), words: kits.words, summary: {} });
});

afterEach(() => cleanup());

function open(reason: 'older' | 'none' | null = null) {
	render(RecoveryStart, { accountId: ACCOUNT, returnTo: '/u/1/mail', reason });
}

async function submitWords() {
	await fireEvent.click(await button(m.settings_ceremony_recovery_reveal()));
	await fireEvent.click(await button(m.common_continue()));
	const fields = await vi.waitFor(() => {
		const found = [...document.querySelectorAll<HTMLInputElement>('input[id^="quiz-"]')];
		expect(found.length).toBeGreaterThan(0);
		return found;
	});
	for (const field of fields) await fireEvent.input(field, { target: { value: kits.words[Number(field.id.slice('quiz-'.length))] } });
	await fireEvent.submit(document.querySelector('form')!);
}

describe('recovery page', () => {
	it.each([
		['older', m.recovery_start_lede_older],
		['none', m.recovery_start_lede_none],
		[null, m.auth_s_recovery_sentence]
	] as const)('says why it appears (%s)', async (reason, text) => {
		open(reason);
		expect(await screen.findByText(text())).toBeTruthy();
	});

	it('lets the person open their mail after setup fails', async () => {
		migration.enrollRecovery.mockRejectedValue(new Error('refused'));
		open('older');
		await submitWords();
		expect(await screen.findByText(m.offline_kit_store_unfinished())).toBeTruthy();
		expect(nav.goto).not.toHaveBeenCalled();
		await fireEvent.click(later()!);
		expect(recoveryDeferred(ACCOUNT)).toBe(true);
		expect(nav.goto).toHaveBeenCalledWith('/u/1/mail');
	});

	it('offers a way on when the words could not be made', async () => {
		kits.prepareKit.mockRejectedValue(new TypeError('Failed to fetch'));
		open();
		await vi.waitFor(() => expect(later()).toBeTruthy());
		await fireEvent.click(later()!);
		expect(recoveryDeferred(ACCOUNT)).toBe(true);
	});

	it('does not offer to skip before anything failed', async () => {
		open();
		await button(m.settings_ceremony_recovery_reveal());
		expect(later()).toBeNull();
	});
});
