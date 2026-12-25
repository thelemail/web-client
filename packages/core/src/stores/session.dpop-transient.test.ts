import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env/public', () => ({
	PUBLIC_API_BASE_URL: 'https://api.test',
	PUBLIC_SUBMISSION_BASE_URL: 'https://submit.test'
}));
vi.stubGlobal('Worker', class {});
vi.mock('$platform', () => ({ platform: { spawnDpop: () => ({}) } }));

const signer = vi.hoisted(() => ({ down: true, calls: 0 }));
vi.mock('$core/dpop/channel', () => ({
	dpopCall: vi.fn(async (cmd: string) => {
		if (cmd !== 'proof') return undefined;
		signer.calls += 1;
		if (signer.down) throw new Error('dpop: proof timed out');
		return { proof: `proof-${signer.calls}` };
	})
}));

vi.mock('$core/keystore/keystore-client', () => ({
	keystore: {
		clear: vi.fn(),
		closeSearchSession: vi.fn(async () => undefined),
		clearAll: vi.fn(),
		status: vi.fn(async () => ({ accounts: [] })),
		subscribe: vi.fn(() => () => {}),
		tryRestoreFromPersistent: vi.fn(),
		disablePersistent: vi.fn()
	}
}));

vi.mock('./accounts.svelte', () => ({
	accounts: {
		list: [],
		byId: (id: string) => ({ accountId: id, slot: 0, email: 'calloway@thelemail.test', addedAt: 1, lastActiveAt: 1 }),
		remove: vi.fn(),
		clear: vi.fn(),
		load: vi.fn(),
		touch: vi.fn(),
		upsert: vi.fn(),
		allocateSlot: () => 1
	}
}));

import { auth } from './auth.svelte';
import { registerTransport } from '$core/api/client';

let seq = 0;
let sent: string[] = [];

function freshId(): string {
	seq += 1;
	return `acc-transient-${seq}`;
}

beforeEach(() => {
	signer.down = true;
	signer.calls = 0;
	sent = [];
	auth.registerSessionRecovery(null);
	registerTransport(async (url, init) => {
		sent.push(url);
		const headers = init?.headers as Record<string, string>;
		if (!headers.DPoP) return new Response(null, { status: 401 });
		const id = url.includes('refresh') ? headers['X-Account-Id'] : '';
		return new Response(JSON.stringify({ accessToken: 'bound-2', tokenType: 'DPoP', expiresInSeconds: 3600, accountId: id }), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
	});
});

describe('a signer that cannot answer', () => {
	it('leaves a bound session in place and retries the refresh later', async () => {
		const id = freshId();
		auth.addSession('bound-1', 1, id, undefined, 'DPoP');
		const recovery = vi.fn(async () => false);
		auth.registerSessionRecovery(recovery);

		expect(await auth.tryRefresh(id)).toBe(false);
		expect(sent).toHaveLength(0);
		expect(recovery).not.toHaveBeenCalled();
		expect(auth.sessionLost(id)).toBe(false);
		expect(auth.getAccessToken(id)).toBe('bound-1');

		signer.down = false;
		expect(await auth.tryRefresh(id)).toBe(true);
		expect(sent).toHaveLength(1);
		expect(auth.getAccessToken(id)).toBe('bound-2');
		expect(auth.sessionLost(id)).toBe(false);
	});
});
