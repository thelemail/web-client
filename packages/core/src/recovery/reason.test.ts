import { expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getCryptoState: vi.fn() }));
vi.mock('$core/api/productKeys', () => api);

const { recoveryReason } = await import('./reason');
const { clearPasswordReset, markPasswordReset } = await import('./reset-notice');

const password = { credentialId: 'a', method: 'password', state: 'active', recordHash: 'x' };
const phrase = (state: string) => ({ credentialId: 'b', method: 'recovery', state, recordHash: 'y' });

it('tells an older phrase from no phrase', async () => {
	api.getCryptoState.mockResolvedValueOnce({ credentials: [password, phrase('active')] });
	expect(await recoveryReason('acct')).toBe('older');
	api.getCryptoState.mockResolvedValueOnce({ credentials: [password, phrase('revoked')] });
	expect(await recoveryReason('acct')).toBe('none');
	api.getCryptoState.mockResolvedValueOnce({ credentials: [password] });
	expect(await recoveryReason('acct')).toBe('none');
});

it('claims neither when the state cannot be read', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	api.getCryptoState.mockRejectedValueOnce(new TypeError('Failed to fetch'));
	expect(await recoveryReason('acct')).toBeNull();
});

it('puts a fresh password reset first', async () => {
	api.getCryptoState.mockResolvedValue({ credentials: [password] });
	markPasswordReset('acct');
	expect(await recoveryReason('acct')).toBe('reset');
	expect(await recoveryReason('other')).toBe('none');
	clearPasswordReset();
});
