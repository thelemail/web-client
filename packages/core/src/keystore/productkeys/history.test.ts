// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { encodeCanonical } from './canonical';
import { historyGenesis, historyNext, verifyHistory } from './convert';
import { b64encode } from './encoding';
import { ProductKeysError } from './errors';

const SCOPE = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';

async function chain(n: number): Promise<{ events: Uint8Array[]; root: Uint8Array }> {
	const events: Uint8Array[] = [];
	let previous = await historyGenesis(SCOPE);
	for (let i = 1; i <= n; i++) {
		const raw = encodeCanonical({
			type: 'thelemail-key-history-event/v1',
			scopeId: SCOPE,
			sequence: i,
			eventType: 'introduced',
			keyId: '8b9c0d1e-2f3a-4b4c-9d6e-7f8091a2b3c4',
			keyEpoch: i,
			profileId: 'mail-classic-v1',
			publicKeyHash: b64encode(new Uint8Array(32).fill(i)),
			previousEventHash: b64encode(previous),
			eventPayload: { publicKeyBytes: b64encode(new Uint8Array([i])), proofOfPossession: null },
			authorization: { kind: 'legacy-backfill-v1' }
		});
		events.push(raw);
		previous = await historyNext(previous, raw);
	}
	return { events, root: previous };
}

async function refused(p: Promise<void>): Promise<string> {
	try {
		await p;
	} catch (err) {
		if (err instanceof ProductKeysError) return err.message;
		throw err;
	}
	return '';
}

describe('verifyHistory', () => {
	it('accepts a complete chain that ends at the committed root', async () => {
		const { events, root } = await chain(3);
		await verifyHistory(SCOPE, events, { count: 3, root });
	});

	it('refuses a gap', async () => {
		const { events, root } = await chain(3);
		expect(await refused(verifyHistory(SCOPE, [events[0], events[2]], { count: 3, root }))).toMatch(/sequence/);
	});

	it('refuses a history cut short of the committed count', async () => {
		const { events } = await chain(3);
		const short = await chain(2);
		expect(await refused(verifyHistory(SCOPE, events.slice(0, 2), { count: 3, root: short.root }))).toMatch(/committed root/);
	});

	it('refuses another scope', async () => {
		const { events } = await chain(1);
		expect(await refused(verifyHistory('8b9c0d1e-2f3a-4b4c-9d6e-7f8091a2b3c4', events))).toMatch(/scope/);
	});

	it('refuses an event that is not canonical JSON', async () => {
		const { events } = await chain(1);
		const loose = new TextEncoder().encode(' ' + new TextDecoder().decode(events[0]));
		expect(await refused(verifyHistory(SCOPE, [loose]))).toMatch(/canonical/);
	});
});
