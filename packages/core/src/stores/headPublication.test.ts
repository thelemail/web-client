// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getCryptoState: vi.fn() }));
vi.mock('$core/api/productKeys', () => api);

import { ApiCallError } from '$core/api/types';
import { headPublication } from './headPublication.svelte';

const accountId = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';
const pending = (delayed = false) => ({ head: null, pendingHead: { transitionId: 't', delayed } });
const done = { head: { head: 'aA==' }, pendingHead: null };

beforeEach(() => {
	vi.useFakeTimers();
	api.getCryptoState.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('headPublication', () => {
	it('polls until no head is pending and reports the delay', async () => {
		api.getCryptoState.mockResolvedValueOnce(pending()).mockResolvedValueOnce(pending(true)).mockResolvedValue(done);
		const settled = headPublication.settled(accountId);
		await vi.advanceTimersByTimeAsync(0);
		expect(headPublication.status(accountId)).toBe('waiting');
		await vi.advanceTimersByTimeAsync(1000);
		expect(headPublication.status(accountId)).toBe('delayed');
		await vi.advanceTimersByTimeAsync(5000);
		expect(await settled).toBe(done);
		expect(headPublication.status(accountId)).toBeNull();
	});

	it('shares one poll between callers', async () => {
		api.getCryptoState.mockResolvedValueOnce(pending()).mockResolvedValue(done);
		const both = Promise.all([headPublication.settled(accountId), headPublication.settled(accountId)]);
		await vi.advanceTimersByTimeAsync(1000);
		expect(await both).toEqual([done, done]);
		expect(api.getCryptoState).toHaveBeenCalledTimes(2);
	});

	it('rides out a server outage but not a lost session', async () => {
		api.getCryptoState.mockRejectedValueOnce(new ApiCallError(503, null, 'down')).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(done);
		const settled = headPublication.settled(accountId);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(await settled).toBe(done);

		api.getCryptoState.mockReset();
		api.getCryptoState.mockRejectedValue(new ApiCallError(401, null, 'signed out'));
		await expect(headPublication.settled(accountId)).rejects.toThrow('signed out');
		expect(headPublication.status(accountId)).toBeNull();
	});
});
