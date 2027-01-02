// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getCryptoState: vi.fn() }));
const keystore = vi.hoisted(() => ({ checkAccountHead: vi.fn() }));
const logged = vi.hoisted(() => ({ checkLoggedHead: vi.fn() }));
vi.mock('$core/api/productKeys', () => api);
vi.mock('./logged-head', () => logged);
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));
vi.mock('$core/products', () => ({ isAuthOrigin: true }));

const migrations = vi.hoisted(() => ({ settleReplacement: vi.fn() }));
vi.mock('./credential-migration', () => migrations);

import { checkAccountHead } from './account-head';
import { requireAccountHead } from './require-account-head';

const accountId = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';

beforeEach(() => {
	api.getCryptoState.mockReset().mockResolvedValue({ head: { version: 2, head: 'AQ==', mac: 'Ag==' } });
	keystore.checkAccountHead.mockReset();
	logged.checkLoggedHead.mockReset().mockResolvedValue('verified');
	migrations.settleReplacement.mockReset().mockResolvedValue(false);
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

	it('takes an unfinished master key replacement before it refuses the head', async () => {
		keystore.checkAccountHead.mockResolvedValueOnce({ status: 'refused', reason: 'signature', enforced: true }).mockResolvedValueOnce({ status: 'verified' });
		migrations.settleReplacement.mockResolvedValue(true);
		expect(await checkAccountHead(accountId)).toBe('verified');
		keystore.checkAccountHead.mockResolvedValue({ status: 'refused', reason: 'signature', enforced: true });
		migrations.settleReplacement.mockResolvedValue(false);
		expect(await checkAccountHead(accountId)).toBe('refused');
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
		expect(keystore.checkAccountHead).toHaveBeenCalledWith({ accountId, head: null, logged: true });
	});
});

describe('account head in the log', () => {
	it('reads the state again when the log has a newer head, then refuses', async () => {
		logged.checkLoggedHead.mockResolvedValue('superseded');
		expect(await checkAccountHead(accountId)).toBe('refused');
		expect(api.getCryptoState).toHaveBeenCalledTimes(2);
		expect(keystore.checkAccountHead).not.toHaveBeenCalled();
	});

	it('holds while the newer head is being activated', async () => {
		api.getCryptoState.mockResolvedValue({ head: null, pendingHead: { stateRevision: 4 } });
		logged.checkLoggedHead.mockResolvedValue('superseded');
		expect(await checkAccountHead(accountId)).toBe('held');
	});

	it('checks the head locally but holds key changes while the log cannot confirm it', async () => {
		logged.checkLoggedHead.mockResolvedValue('held');
		keystore.checkAccountHead.mockResolvedValue({ status: 'unconfirmed' });
		expect(await checkAccountHead(accountId)).toBe('unconfirmed');
		expect(keystore.checkAccountHead).toHaveBeenCalledWith(expect.objectContaining({ logged: false }));
		await expect(requireAccountHead(accountId)).rejects.toMatchObject({ status: 'unconfirmed' });
	});

	it('still refuses an older head while the log cannot be read', async () => {
		logged.checkLoggedHead.mockResolvedValue('held');
		keystore.checkAccountHead.mockResolvedValue({ status: 'refused', reason: 'rollback', enforced: true });
		expect(await checkAccountHead(accountId)).toBe('refused');
	});

	it('refuses on a device that never accepted a head', async () => {
		logged.checkLoggedHead.mockResolvedValue('refused');
		expect(await checkAccountHead(accountId)).toBe('refused');
	});
});
