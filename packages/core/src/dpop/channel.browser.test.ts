import { describe, expect, it } from 'vitest';
import { platform } from '$platform';
import { dpopCall } from './channel';
import { forgetDpopKey } from './keys';
import { jwkThumbprint, type DpopJwk } from './proof';
import type { DpopReply } from './protocol';

function thumbprintOf(proof: string): Promise<string> {
	const std = proof.split('.')[0].replaceAll('-', '+').replaceAll('_', '/');
	const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
	const header = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
	return jwkThumbprint(header.jwk as DpopJwk);
}

const request = { htm: 'GET', htu: 'https://api.test.thelemail.local/v1/me' };

async function fromAnotherTab(slot: string): Promise<string> {
	const worker = platform.spawnDpop!();
	try {
		const reply = await new Promise<DpopReply>((resolve) => {
			worker.onmessage = (ev: MessageEvent<DpopReply>) => resolve(ev.data);
			worker.postMessage({ id: 'other', cmd: 'proof', args: { slot, ...request } });
		});
		if (reply.error) throw new Error(reply.error);
		return (reply.value as { proof: string }).proof;
	} finally {
		worker.terminate();
	}
}

describe('dpop worker', () => {
	it('persists one key per account that another tab signs with too', async () => {
		const slot = `acct-${crypto.randomUUID()}`;
		const { proof } = await dpopCall<{ proof: string }>('proof', { slot, ...request });
		expect(await thumbprintOf(await fromAnotherTab(slot))).toBe(await thumbprintOf(proof));
		await dpopCall('forget', { slot });
		const again = await dpopCall<{ proof: string }>('proof', { slot, ...request });
		expect(await thumbprintOf(again.proof)).not.toBe(await thumbprintOf(proof));
		await forgetDpopKey({ slot });
	});

	it('moves a pending key onto the account', async () => {
		const pending = `pending:${crypto.randomUUID()}`;
		const account = `acct-${crypto.randomUUID()}`;
		const { proof } = await dpopCall<{ proof: string }>('proof', { slot: pending, ...request });
		await dpopCall('adopt', { from: pending, to: account });
		expect(await thumbprintOf(await fromAnotherTab(account))).toBe(await thumbprintOf(proof));
		await forgetDpopKey({ slot: account });
	});
});
