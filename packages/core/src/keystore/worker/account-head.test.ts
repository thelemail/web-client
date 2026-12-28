// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import raw from '../../interop/vectors/account-head-mark-v1.json?raw';
import { utf8 } from '../productkeys/canonical';
import { b64decode } from '../productkeys/encoding';
import { fail } from '../productkeys/errors';
import type { HeadCandidate, HeadMark } from '../productkeys/headMark';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({
	Api: class {
		static init() {}
	}
}));

const headDb = vi.hoisted(() => ({ marks: new Map<string, unknown>(), broken: false }));
vi.mock('../headmarks/store', async () => {
	const { checkHeadMark } = await import('../productkeys/headMark');
	return {
		getHeadMark: async (id: string) => headDb.marks.get(id) ?? null,
		advanceHeadMark: async (next: HeadCandidate) => {
			if (headDb.broken) throw new DOMException('full', 'QuotaExceededError');
			const accepted = headDb.marks.get(next.mark.accountId) as HeadMark | undefined;
			if (accepted) checkHeadMark(accepted, next);
			headDb.marks.set(next.mark.accountId, next.mark);
		},
		requireNoHeadMark: async (id: string) => {
			if (headDb.marks.has(id)) fail('missing');
		}
	};
});

const { awaitsHeadCheck, handleCheckAccountHead } = await import('./account-head');
const { vaults } = await import('./state');

const file = JSON.parse(raw) as { accountId: string; amk: string; cases: { name: string; head: string; mac: string }[] };
const accountId = file.accountId;

function head(name: string) {
	const c = file.cases.find((x) => x.name === name)!;
	return { raw: utf8(c.head), mac: b64decode(c.mac) };
}

beforeEach(() => {
	headDb.marks.clear();
	headDb.broken = false;
	vaults.clear();
	vaults.set(accountId, { accountId, masterKey: b64decode(file.amk) } as never);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const gated = () => awaitsHeadCheck('prepareKeyRotation', { accountId });

describe('account head in the keystore', () => {
	it('holds key changes until a head is accepted', async () => {
		expect(gated()).toBe(true);
		expect(await handleCheckAccountHead({ accountId, head: head('same head again'), logged: true })).toEqual({ status: 'verified' });
		expect(gated()).toBe(false);
	});

	it('refuses an older head and closes the gate again', async () => {
		await handleCheckAccountHead({ accountId, head: head('same head again'), logged: true });
		expect(await handleCheckAccountHead({ accountId, head: head('older head'), logged: true })).toEqual({ status: 'refused', reason: 'rollback', enforced: true });
		expect(gated()).toBe(true);
	});

	it('refuses an account whose accepted head is gone', async () => {
		expect(await handleCheckAccountHead({ accountId, head: null, logged: true })).toEqual({ status: 'verified' });
		await handleCheckAccountHead({ accountId, head: head('same head again'), logged: true });
		expect(await handleCheckAccountHead({ accountId, head: null, logged: true })).toEqual({ status: 'refused', reason: 'missing', enforced: true });
	});

	it('does not enforce a bad mac before the first accepted head', async () => {
		const forged = { ...head('same head again'), mac: new Uint8Array(32) };
		expect(await handleCheckAccountHead({ accountId, head: forged, logged: true })).toEqual({ status: 'refused', reason: 'signature', enforced: false });
		expect(gated()).toBe(true);
	});

	it('keeps the gate closed for a head the log has not confirmed, but still refuses an older one', async () => {
		expect(await handleCheckAccountHead({ accountId, head: head('same head again'), logged: false })).toEqual({ status: 'unconfirmed' });
		expect(gated()).toBe(true);
		expect(await handleCheckAccountHead({ accountId, head: head('older head'), logged: false })).toEqual({ status: 'refused', reason: 'rollback', enforced: true });
	});

	it('holds when the mark cannot be written', async () => {
		headDb.broken = true;
		expect(await handleCheckAccountHead({ accountId, head: head('same head again'), logged: true })).toEqual({ status: 'held' });
		expect(gated()).toBe(true);
	});
});
