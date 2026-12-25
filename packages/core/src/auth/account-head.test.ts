// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getCryptoState: vi.fn() }));
const keystore = vi.hoisted(() => ({ checkAccountHead: vi.fn() }));
vi.mock('$core/api/productKeys', () => api);
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));
vi.mock('$core/products', () => ({ isAuthOrigin: true }));

import { checkAccountHead } from './account-head';
import { requireAccountHead } from './require-account-head';

const accountId = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';

beforeEach(() => {
	api.getCryptoState.mockReset().mockResolvedValue({ head: { version: 2, head: 'AQ==', mac: 'Ag==' } });
	keystore.checkAccountHead.mockReset();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('account head check', () => {
	it('reads the head again before it calls an older one a rollback', async () => {
		keystore.checkAccountHead.mockResolvedValueOnce({ status: 'refused', reason: 'rollback', enforced: true }).mockResolvedValueOnce({ status: 'verified' });
		expect(await checkAccountHead(accountId)).toBe('verified');
		expect(api.getCryptoState).toHaveBeenCalledTimes(2);
	});

	it('refuses when the older head comes back', async () => {
		keystore.checkAccountHead.mockResolvedValue({ status: 'refused', reason: 'rollback', enforced: true });
		expect(await checkAccountHead(accountId)).toBe('refused');
		await expect(requireAccountHead(accountId)).rejects.toMatchObject({ status: 'refused' });
	});

	it('does not lock out a browser that never accepted a head', async () => {
		keystore.checkAccountHead.mockResolvedValue({ status: 'refused', reason: 'signature', enforced: false });
		expect(await checkAccountHead(accountId)).toBe('held');
	});

	it('holds key changes while the server cannot be reached', async () => {
		api.getCryptoState.mockRejectedValue(new TypeError('fetch failed'));
		expect(await checkAccountHead(accountId)).toBe('held');
		await expect(requireAccountHead(accountId)).rejects.toMatchObject({ status: 'held' });
	});

	it('passes no head for an account without a v2 head', async () => {
		api.getCryptoState.mockResolvedValue({ head: null });
		keystore.checkAccountHead.mockResolvedValue({ status: 'verified' });
		await checkAccountHead(accountId);
		expect(keystore.checkAccountHead).toHaveBeenCalledWith({ accountId, head: null });
	});
});
