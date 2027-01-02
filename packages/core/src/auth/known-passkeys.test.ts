// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './memory-storage.fixture';
import { knownPasskeys } from './known-passkeys';

vi.stubGlobal('localStorage', memoryStorage());

const KEY = 'thelemail:passkeys';
const input = (n: number) => new Uint8Array(32).fill(n);

describe('knownPasskeys', () => {
	beforeEach(() => localStorage.clear());

	it('returns the passkeys of one account, newest first, and replaces a repeated one', () => {
		knownPasskeys.remember('a', { credentialId: 'one', prfInput: input(1) });
		knownPasskeys.remember('b', { credentialId: 'two', prfInput: input(2) });
		knownPasskeys.remember('a', { credentialId: 'three', prfInput: input(3) });
		knownPasskeys.remember('a', { credentialId: 'one', prfInput: input(4) });
		expect(knownPasskeys.evaluations('a')).toEqual([
			{ credentialId: 'one', prfInput: input(4) },
			{ credentialId: 'three', prfInput: input(3) }
		]);
		expect(knownPasskeys.evaluations()).toHaveLength(3);
	});

	it('forgets one passkey, one account or everything', () => {
		knownPasskeys.remember('a', { credentialId: 'one', prfInput: input(1) });
		knownPasskeys.remember('a', { credentialId: 'two', prfInput: input(2) });
		knownPasskeys.remember('b', { credentialId: 'three', prfInput: input(3) });
		knownPasskeys.drop('one');
		expect(knownPasskeys.evaluations('a').map((e) => e.credentialId)).toEqual(['two']);
		knownPasskeys.forget('a');
		expect(knownPasskeys.evaluations().map((e) => e.credentialId)).toEqual(['three']);
		knownPasskeys.clear();
		expect(localStorage.getItem(KEY)).toBeNull();
	});

	it('ignores anything stored that is not a passkey', () => {
		const good = { accountId: 'a', credentialId: 'one', prfInput: btoa(String.fromCharCode(...input(1))) };
		localStorage.setItem(KEY, JSON.stringify([null, {}, { ...good, prfInput: 'AAAA' }, { ...good, credentialId: 'a b' }, good]));
		expect(knownPasskeys.evaluations()).toHaveLength(1);
		localStorage.setItem(KEY, '{');
		expect(knownPasskeys.evaluations()).toEqual([]);
	});
});
