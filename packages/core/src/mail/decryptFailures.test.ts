import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const report = vi.fn();
const listAccountKeys = vi.fn();

vi.mock('$core/api/me', () => ({ reportDecryptFailures: (...a: unknown[]) => report(...a) }));
vi.mock('$core/keystore/keystore-client', () => ({ keystore: { listAccountKeys: (...a: unknown[]) => listAccountKeys(...a) } }));

import { noteDecryptFailure } from './decryptFailures';

const PQ = 'aa'.repeat(32);
const CLASSIC = 'bb'.repeat(20);

async function flushed() {
	await vi.runAllTimersAsync();
	return report.mock.calls.map(([body, accountId]) => ({ accountId, failures: body.failures }));
}

beforeEach(() => {
	vi.useFakeTimers();
	report.mockReset().mockResolvedValue(undefined);
	listAccountKeys.mockReset().mockResolvedValue({
		ok: true,
		keyVersion: 1,
		keys: [
			{ scope: 'internal-pq', fingerprintHex: PQ, keyVersion: 1, isCurrent: true },
			{ scope: 'external', fingerprintHex: CLASSIC, keyVersion: 1, isCurrent: true }
		]
	});
});

afterEach(() => {
	vi.useRealTimers();
});

describe('decrypt failure reports', () => {
	it('groups failures by the profile of the addressed key and counts each item once', async () => {
		noteDecryptFailure('acct-1', 'body', 'invalid_ciphertext', '/v1/blobs/a', PQ.toUpperCase());
		noteDecryptFailure('acct-1', 'body', 'invalid_ciphertext', '/v1/blobs/a', PQ);
		noteDecryptFailure('acct-1', 'body', 'no_matching_key', '/v1/blobs/b', PQ);
		noteDecryptFailure('acct-1', 'attachment', 'unknown', 'att-1', CLASSIC);
		noteDecryptFailure('acct-1', 'preview', 'invalid_ciphertext', 'p-1');

		expect(await flushed()).toEqual([
			{
				accountId: 'acct-1',
				failures: expect.arrayContaining([
					{ profile: 'mail-pq-v1', kind: 'body', count: 2 },
					{ profile: 'mail-classic-v1', kind: 'attachment', count: 1 },
					{ profile: 'unknown', kind: 'preview', count: 1 }
				])
			}
		]);
	});

	it('ignores a locked keystore and network errors', async () => {
		noteDecryptFailure('acct-2', 'body', 'locked', '/v1/blobs/c', PQ);
		noteDecryptFailure('acct-2', 'attachment', 'network', 'att-2', PQ);

		expect(await flushed()).toEqual([]);
	});

	it('reports each account on its own', async () => {
		noteDecryptFailure('acct-3', 'body', 'invalid_ciphertext', '/v1/blobs/d', PQ);
		noteDecryptFailure('acct-4', 'body', 'invalid_ciphertext', '/v1/blobs/d', PQ);

		expect((await flushed()).map((r) => r.accountId).sort()).toEqual(['acct-3', 'acct-4']);
	});
});
