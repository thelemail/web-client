// @vitest-environment node
import { describe, expect, it } from 'vitest';
import raw from '../../interop/vectors/account-head-mark-v1.json?raw';
import { utf8 } from './canonical';
import { b64decode } from './encoding';
import { ProductKeysError } from './errors';
import { headHash, verifyHeadMac } from './head';
import type { HeadMark } from './headMark';
import { checkHeadMark, headCandidate } from './headMark';

type MarkJSON = Omit<HeadMark, 'headHash' | 'authorityKey'> & { headHash: string };

interface CaseJSON {
	name: string;
	mark: MarkJSON | null;
	head: string;
	hash: string;
	mac: string;
	next?: MarkJSON;
	error?: string;
}

const file = JSON.parse(raw) as { accountId: string; amk: string; cases: CaseJSON[] };
const toMark = (m: MarkJSON): HeadMark => ({ ...m, headHash: b64decode(m.headHash) });

describe('account head mark vectors', () => {
	it.each(file.cases)('$name', async (c) => {
		const head = utf8(c.head);
		expect(await headHash(head)).toEqual(b64decode(c.hash));
		await verifyHeadMac(b64decode(file.amk), file.accountId, head, b64decode(c.mac));
		const next = await headCandidate(head);
		let code: string | undefined;
		try {
			if (c.mark) checkHeadMark(toMark(c.mark), next);
		} catch (err) {
			if (!(err instanceof ProductKeysError)) throw err;
			code = err.code;
		}
		expect(code).toBe(c.error);
		if (c.next) expect(next.mark).toEqual(toMark(c.next));
	});
});
