import { beforeEach, describe, expect, it, vi } from 'vitest';

const { lookupAccount, seen } = vi.hoisted(() => ({
	lookupAccount: vi.fn(async (email: string) => ({ email })),
	seen: vi.fn()
}));

vi.mock('$core/api/accounts', () => ({ lookupAccount }));
vi.mock('./seen-idb', () => ({ getSeen: seen }));

import { lookupDirectory } from './lookup';

describe('lookupDirectory', () => {
	beforeEach(() => {
		lookupAccount.mockClear();
		seen.mockReset();
	});

	it('does not tell the server which keys this device has pinned', async () => {
		seen.mockResolvedValue({ address: 'bob@thelemail.com', keyFingerprint: 'ab12', pqKeyFingerprint: 'cd34', version: 3 });
		await lookupDirectory('bob@thelemail.com');
		expect(seen).not.toHaveBeenCalled();
		expect(lookupAccount).toHaveBeenCalledWith('bob@thelemail.com', undefined);
	});

	it('passes an explicitly requested previous key', async () => {
		await lookupDirectory('bob@thelemail.com', { previousKeyFingerprint: 'cd34' });
		expect(lookupAccount).toHaveBeenCalledWith('bob@thelemail.com', 'cd34');
	});
});
