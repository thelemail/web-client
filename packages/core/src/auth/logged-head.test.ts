// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	policy: { mode: 'enforce' } as { mode: string } | null,
	verifyRecord: vi.fn(),
	checkAbsent: vi.fn(),
	publications: vi.fn(),
	headHash: vi.fn()
}));
vi.mock('$core/directory/tlog/policy', () => ({
	get TLOG_POLICY() {
		return h.policy;
	}
}));
vi.mock('$core/directory/tlog/log-client', () => ({ logClient: () => ({ checkAbsent: h.checkAbsent }) }));
vi.mock('$core/directory/verify', () => ({ verifyDirectoryRecord: h.verifyRecord }));
vi.mock('$core/api/productKeys', () => ({ listHeadPublications: h.publications }));
vi.mock('$core/keystore/productkeys/head', () => ({ headHash: h.headHash }));

import type { CryptoStateResponse } from '$core/api/productKeys';
import { parseAccountState } from '$core/directory/accountState';
import { DirectoryVerificationError } from '$core/directory/errors';
import { b64ToBytes, hexToBytes } from '$core/keys/encode';
import vectors from '$core/interop/vectors/account-state.json';
import { checkLoggedHead } from './logged-head';

const first = vectors.cases.find((c) => c.name === 'first head')!;
const record = parseAccountState(b64ToBytes(first.record))!;

function state(over: Partial<CryptoStateResponse> = {}): CryptoStateResponse {
	return {
		head: { version: 2, head: 'AQ==', mac: 'Ag==' },
		publicationEvidence: { stateRevision: 1, headHash: '', record: first.record, signature: first.signature, logIndex: 4, inclusionProof: 'proof' },
		...over
	} as CryptoStateResponse;
}

beforeEach(() => {
	h.policy = { mode: 'enforce' };
	h.verifyRecord.mockReset().mockResolvedValue({ state: 'verified' });
	h.checkAbsent.mockReset().mockResolvedValue(undefined);
	h.headHash.mockReset().mockResolvedValue(hexToBytes(record.headHash));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('logged account head', () => {
	it('accepts the head named by the newest record', async () => {
		expect(await checkLoggedHead(record.accountId, state())).toBe('verified');
		expect(h.verifyRecord.mock.calls[0][0]).toMatchObject({ label: `account-state/${record.accountId}`, tlogProof: 'proof' });
	});

	it('does not accept evidence for a different head', async () => {
		h.headHash.mockResolvedValue(new Uint8Array(32));
		expect(await checkLoggedHead(record.accountId, state())).toBe('superseded');
		expect(h.verifyRecord).not.toHaveBeenCalled();
	});

	it('does not accept an older logged head on a new device', async () => {
		h.verifyRecord.mockRejectedValue(new DirectoryVerificationError('tlog_not_current'));
		expect(await checkLoggedHead(record.accountId, state())).toBe('superseded');
	});

	it('refuses a history that does not add up', async () => {
		h.verifyRecord.mockRejectedValue(new DirectoryVerificationError('tlog_records_incomplete'));
		expect(await checkLoggedHead(record.accountId, state())).toBe('refused');
	});

	it('holds while the log cannot be read', async () => {
		h.verifyRecord.mockRejectedValue(new DirectoryVerificationError('tlog_index_unavailable'));
		expect(await checkLoggedHead(record.accountId, state())).toBe('held');
	});

	it('checks that the log holds nothing when the server sends no evidence', async () => {
		expect(await checkLoggedHead(record.accountId, state({ publicationEvidence: null, logLabelProof: 'AQ==' }))).toBe('verified');
		h.checkAbsent.mockRejectedValue(new DirectoryVerificationError('tlog_not_current'));
		expect(await checkLoggedHead(record.accountId, state({ publicationEvidence: null, logLabelProof: 'AQ==' }))).toBe('superseded');
	});

	it('only reports in monitor mode', async () => {
		h.policy = { mode: 'monitor' };
		h.verifyRecord.mockRejectedValue(new DirectoryVerificationError('tlog_records_incomplete'));
		expect(await checkLoggedHead(record.accountId, state())).toBe('verified');
	});
});
