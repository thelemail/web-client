import { afterEach, describe, expect, it } from 'vitest';
import type { HeadCandidate } from '../productkeys/headMark';
import { advanceHeadMark, getHeadMark, requireNoHeadMark } from './store';

let accountId = crypto.randomUUID();

afterEach(() => {
	accountId = crypto.randomUUID();
});

function candidate(stateRevision: number, fill = stateRevision): HeadCandidate {
	return {
		mark: {
			accountId,
			stateRevision,
			headHash: new Uint8Array(32).fill(fill),
			authEpoch: stateRevision,
			sessionEpoch: 1,
			recoveryEpoch: 0,
			amkEpoch: 0,
			keyEpoch: 1,
			cryptoGeneration: 0,
			historyEventCount: 1,
			authorityEpoch: 1,
			authorityKeyId: 'authority',
			products: [{ product: 'app', productKeyEpoch: 1 }]
		},
		previousHeadHash: stateRevision > 1 ? new Uint8Array(32).fill(stateRevision - 1) : null
	};
}

describe('head mark store', () => {
	it('keeps the newest head and refuses an older one', async () => {
		await advanceHeadMark(candidate(1));
		await advanceHeadMark(candidate(2));
		await expect(advanceHeadMark(candidate(1))).rejects.toMatchObject({ code: 'rollback' });
		expect((await getHeadMark(accountId))?.stateRevision).toBe(2);
	});

	it('lets one of two concurrent writers of the same revision win', async () => {
		await advanceHeadMark(candidate(1));
		const results = await Promise.allSettled([advanceHeadMark(candidate(2)), advanceHeadMark(candidate(2, 9))]);
		expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
		expect((results[1] as PromiseRejectedResult).reason).toMatchObject({ code: 'fork' });
		expect((await getHeadMark(accountId))?.headHash[0]).toBe(2);
	});

	it('does not let a slow older writer replace a newer head', async () => {
		const results = await Promise.allSettled([advanceHeadMark(candidate(3)), advanceHeadMark(candidate(1))]);
		expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
		expect((await getHeadMark(accountId))?.stateRevision).toBe(3);
	});

	it('refuses a missing head once one was accepted', async () => {
		await requireNoHeadMark(accountId);
		await advanceHeadMark(candidate(1));
		await expect(requireNoHeadMark(accountId)).rejects.toMatchObject({ code: 'missing' });
	});

	it('keeps the authority key when the same authority signs the next head', async () => {
		const first = candidate(1);
		first.mark.authorityKey = new Uint8Array([7]);
		await advanceHeadMark(first);
		await advanceHeadMark(candidate(2));
		expect((await getHeadMark(accountId))?.authorityKey).toEqual(new Uint8Array([7]));
	});
});
