import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env/public', () => ({
	PUBLIC_API_BASE_URL: 'https://api.test',
	PUBLIC_SUBMISSION_BASE_URL: 'https://submit.test'
}));
vi.stubGlobal('Worker', class {});
vi.mock('$platform', () => ({ platform: { spawnDpop: () => ({}) } }));
vi.mock('$core/realtime/device', () => ({ deviceId: () => 'device-1' }));

const proofs = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[], fail: false }));
vi.mock('$core/dpop/channel', () => ({
	dpopCall: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
		if (cmd !== 'proof') return undefined;
		if (proofs.fail) throw new Error('dpop: proof timed out');
		proofs.calls.push(args);
		return { proof: `proof-${proofs.calls.length}` };
	})
}));

import { apiBlobFetch, apiFetch, registerAuthRouter, registerTransport } from './client';
import { DpopUnavailableError, forgetNonces } from '$core/dpop/client';
import { resetServerClock } from './serverclock';
import { ApiCallError } from './types';

const ACCOUNT = 'acct-1';

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json', ...headers }
	});
}

const nonceRequired = (status: number, nonce: string) =>
	json(status, { error: { code: 'use_dpop_nonce', message: 'a fresh DPoP nonce is required' } }, {
		'DPoP-Nonce': nonce,
		'WWW-Authenticate': 'DPoP algs="ES256", error="use_dpop_nonce"'
	});

let token = 'tok-1';
let tokenType: 'DPoP' | 'Bearer' = 'DPoP';
let refreshes = 0;
let seen: { url: string; headers: Record<string, string> }[] = [];

beforeEach(() => {
	token = 'tok-1';
	tokenType = 'DPoP';
	refreshes = 0;
	seen = [];
	proofs.calls = [];
	proofs.fail = false;
	forgetNonces();
	resetServerClock();
	registerAuthRouter({
		currentAccountId: () => ACCOUNT,
		getAccessToken: () => token,
		getTokenType: () => tokenType,
		onUnauthorized: async () => {
			refreshes += 1;
			token = 'tok-2';
			return true;
		}
	});
});

function capture(respond: (n: number) => Response) {
	registerTransport(async (url, init) => {
		seen.push({ url, headers: { ...(init?.headers as Record<string, string>) } });
		return respond(seen.length);
	});
}

describe('DPoP on API requests', () => {
	it('sends a bound token with the DPoP scheme and a proof for the exact request', async () => {
		capture(() => json(200, { ok: true }));
		await apiFetch('/v1/me?x=1', { method: 'GET' });
		expect(seen[0].headers.Authorization).toBe('DPoP tok-1');
		expect(seen[0].headers.DPoP).toBe('proof-1');
		expect(proofs.calls[0]).toMatchObject({ slot: ACCOUNT, htm: 'GET', htu: 'https://api.test/v1/me?x=1' });
		expect(proofs.calls[0].ath).toBe('ZdzxbqPfpJBpYoCJ60p1SDBw9VhLKiHuZJErX2IfEto');
	});

	it('keeps the Bearer scheme for an unbound token but still attaches a proof', async () => {
		tokenType = 'Bearer';
		capture(() => json(200, {}));
		await apiFetch('/v1/me');
		expect(seen[0].headers.Authorization).toBe('Bearer tok-1');
		expect(seen[0].headers.DPoP).toBe('proof-1');
	});

	it('signs token endpoints with the slot it is given and no access token', async () => {
		capture(() => json(200, {}));
		await apiFetch('/v1/auth/login/complete', { method: 'POST', body: {}, skipAuth: true, dpopSlot: 'pending:abc' });
		expect(seen[0].headers.Authorization).toBeUndefined();
		expect(proofs.calls[0]).toMatchObject({ slot: 'pending:abc', htm: 'POST' });
		expect(proofs.calls[0].ath).toBeUndefined();
	});

	it('signs a refresh with the account key', async () => {
		capture(() => json(200, {}));
		await apiFetch('/v1/auth/refresh', { method: 'POST', skipAuth: true, accountId: 'acct-9' });
		expect(proofs.calls[0]).toMatchObject({ slot: 'acct-9' });
	});

	it('sends no proof on anonymous calls', async () => {
		capture(() => json(200, {}));
		await apiFetch('/v1/auth/opaque-parameters', { skipAuth: true });
		expect(seen[0].headers.DPoP).toBeUndefined();
		expect(proofs.calls).toHaveLength(0);
	});

	it('retries once with the server nonce and a fresh proof', async () => {
		capture((n) => (n === 1 ? nonceRequired(400, 'nonce-a') : json(200, { done: true })));
		const out = await apiFetch<{ done: boolean }>('/v1/auth/refresh', { method: 'POST', skipAuth: true, accountId: ACCOUNT });
		expect(out.done).toBe(true);
		expect(seen).toHaveLength(2);
		expect(seen[0].headers.DPoP).not.toBe(seen[1].headers.DPoP);
		expect(proofs.calls[1].nonce).toBe('nonce-a');
		expect(refreshes).toBe(0);
	});

	it('does not retry a nonce challenge twice', async () => {
		capture(() => nonceRequired(400, 'nonce-b'));
		const err = await apiFetch('/v1/auth/refresh', { method: 'POST', skipAuth: true, accountId: ACCOUNT }).catch((e) => e);
		expect(err).toBeInstanceOf(ApiCallError);
		expect((err as ApiCallError).status).toBe(400);
		expect(seen).toHaveLength(2);
	});

	it('keeps the nonce retry separate from the refresh retry', async () => {
		capture((n) => {
			if (n === 1) return nonceRequired(401, 'nonce-c');
			if (n === 2) return json(401, { error: { code: 'invalid_credentials', message: 'expired' } });
			return json(200, { ok: true });
		});
		await apiFetch('/v1/me');
		expect(seen).toHaveLength(3);
		expect(refreshes).toBe(1);
		expect(seen[2].headers.Authorization).toBe('DPoP tok-2');
		expect(new Set(seen.map((s) => s.headers.DPoP)).size).toBe(3);
	});

	it('reuses the latest nonce for later requests to the same origin only', async () => {
		capture(() => json(200, {}, { 'DPoP-Nonce': 'nonce-d' }));
		await apiFetch('/v1/me');
		await apiFetch('/v1/me');
		await apiFetch('/v1/submissions', { baseUrl: 'https://submit.test' });
		expect(proofs.calls[0].nonce).toBeUndefined();
		expect(proofs.calls[1].nonce).toBe('nonce-d');
		expect(proofs.calls[2].nonce).toBeUndefined();
	});

	it('shifts iat only when the server clock is more than 30 seconds away', async () => {
		capture((n) =>
			json(200, {}, { Date: new Date(Date.now() + (n === 1 ? 10_000 : 120_000)).toUTCString() })
		);
		await apiFetch('/v1/me');
		await apiFetch('/v1/me');
		await apiFetch('/v1/me');
		expect(proofs.calls[1].serverClockOffsetMs).toBe(0);
		expect(proofs.calls[2].serverClockOffsetMs as number).toBeGreaterThan(110_000);
	});

	it('sends nothing when no proof can be made and fails like the network', async () => {
		proofs.fail = true;
		capture(() => json(200, {}));
		await expect(apiFetch('/v1/me')).rejects.toBeInstanceOf(DpopUnavailableError);
		tokenType = 'Bearer';
		await expect(apiFetch('/v1/me')).rejects.toBeInstanceOf(TypeError);
		await expect(
			apiFetch('/v1/auth/refresh', { method: 'POST', skipAuth: true, skipRetryOnUnauthorized: true, accountId: ACCOUNT })
		).rejects.toBeInstanceOf(TypeError);
		expect(seen).toHaveLength(0);
		expect(refreshes).toBe(0);
	});

	it('signs a fresh proof for a blob fetch retried after a nonce challenge', async () => {
		capture((n) => (n === 1 ? nonceRequired(401, 'nonce-e') : new Response('bytes', { status: 200 })));
		const resp = await apiBlobFetch('/v1/blobs/1');
		expect(await resp.text()).toBe('bytes');
		expect(seen).toHaveLength(2);
		expect(proofs.calls[1].nonce).toBe('nonce-e');
		expect(seen[1].headers.DPoP).toBe('proof-2');
	});
});
