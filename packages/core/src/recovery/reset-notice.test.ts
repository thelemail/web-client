import { beforeEach, expect, it } from 'vitest';
import { clearPasswordReset, markPasswordReset, passwordResetNoted } from './reset-notice';

beforeEach(() => sessionStorage.clear());

it('remembers which account was reset until it is cleared', () => {
	expect(passwordResetNoted()).toBe(false);
	markPasswordReset('acct-1');
	expect(passwordResetNoted()).toBe(true);
	expect(passwordResetNoted('acct-1')).toBe(true);
	expect(passwordResetNoted('acct-2')).toBe(false);
	clearPasswordReset();
	expect(passwordResetNoted()).toBe(false);
});

it('notes a reset whose account is not known yet', () => {
	markPasswordReset('');
	expect(passwordResetNoted()).toBe(true);
	expect(passwordResetNoted('acct-1')).toBe(false);
});
