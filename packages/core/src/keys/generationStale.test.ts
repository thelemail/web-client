import { beforeEach, describe, expect, it, vi } from 'vitest';

const deps = vi.hoisted(() => ({
	forgetSenderKeys: vi.fn(),
	load: vi.fn()
}));

vi.mock('$core/mail/senderKeyCache', () => ({ forgetSenderKeys: deps.forgetSenderKeys }));
vi.mock('$core/stores/accountKeys.svelte', () => ({ accountKeys: { load: deps.load } }));

import { ApiCallError } from '$core/api/types';
import { withFreshKeys } from './generationStale';

function stale(): ApiCallError {
	return new ApiCallError(409, { error: { code: 'crypto_generation_stale', message: 'a key changed' } }, 'a key changed');
}

beforeEach(() => {
	vi.clearAllMocks();
	deps.load.mockResolvedValue(undefined);
});

describe('withFreshKeys', () => {
	it('refreshes the account keys and encrypts again after a stale refusal', async () => {
		const order: string[] = [];
		deps.forgetSenderKeys.mockImplementation(() => order.push('forget'));
		deps.load.mockImplementation(async () => {
			order.push('load');
		});
		let calls = 0;
		const out = await withFreshKeys('acc-a', async () => {
			calls++;
			order.push(`attempt ${calls}`);
			if (calls === 1) throw stale();
			return 'stored';
		});
		expect(out).toBe('stored');
		expect(order).toEqual(['attempt 1', 'forget', 'load', 'attempt 2']);
		expect(deps.forgetSenderKeys).toHaveBeenCalledWith('acc-a');
		expect(deps.load).toHaveBeenCalledWith('acc-a');
	});

	it('gives up after one fresh attempt', async () => {
		const op = vi.fn().mockRejectedValue(stale());
		await expect(withFreshKeys('acc-a', op)).rejects.toBeInstanceOf(ApiCallError);
		expect(op).toHaveBeenCalledTimes(2);
	});

	it('leaves other failures alone', async () => {
		const op = vi.fn().mockRejectedValue(new ApiCallError(409, { error: { code: 'stale_revision', message: 'x' } }, 'x'));
		await expect(withFreshKeys('acc-a', op)).rejects.toBeInstanceOf(ApiCallError);
		expect(op).toHaveBeenCalledTimes(1);
		expect(deps.load).not.toHaveBeenCalled();
	});
});
