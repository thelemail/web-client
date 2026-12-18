import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ version: '0.0.0-test', browser: true }));
vi.mock('$platform', () => ({ platform: { spawnDpop: () => ({}) } }));

const proofs = vi.hoisted(() => ({ calls: [] as Record<string, unknown>[] }));
vi.mock('$core/dpop/channel', () => ({
	dpopCall: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
		if (cmd !== 'proof') return undefined;
		proofs.calls.push(args);
		return { proof: `proof-${proofs.calls.length}` };
	})
}));

import { acknowledge, createRequest, redeem } from './api';
import { forgetNonces } from '$core/dpop/client';

let seen: { url: string; headers: Record<string, string> }[] = [];
let respond: (n: number) => Response = () => new Response(null, { status: 204 });

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

beforeEach(() => {
	seen = [];
	proofs.calls = [];
	forgetNonces();
	vi.stubGlobal('Worker', class {});
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		seen.push({ url, headers: { ...(init.headers as Record<string, string>) } });
		return respond(seen.length);
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('host token calls carry DPoP proofs', () => {
	it('signs the handoff request and its redemption with the same slot', async () => {
		respond = (n) => json(200, n === 1 ? { requestId: 'r' } : { accountId: 'a', tokenType: 'DPoP' });
		await createRequest('pending:handoff:s', {
			state: 's',
			codeChallenge: 'c',
			codeChallengeMethod: 'S256',
			receiverPublicKey: 'k',
			expectedAccountId: null,
			existingSessionId: null
		}, 'csrf');
		await redeem('pending:handoff:s', { requestId: 'r', code: 'c', state: 's', verifier: 'v', remember: true }, 'csrf');
		expect(proofs.calls.map((c) => c.slot)).toEqual(['pending:handoff:s', 'pending:handoff:s']);
		expect(proofs.calls[0]).toMatchObject({ htm: 'POST', htu: `${window.location.origin}/v1/auth/handoffs/requests` });
		expect(seen[0].headers.DPoP).toBe('proof-1');
		expect(seen[0].headers.Authorization).toBeUndefined();
	});

	it('sends a bound token with the DPoP scheme and its hash', async () => {
		respond = () => json(200, { accountId: 'a', sessionId: 's', cookieInstalled: true });
		await acknowledge('r', 'pending:handoff:s', { accessToken: 'tok', tokenType: 'DPoP' }, { envelopeDigest: 'd', identityManifestHash: 'h' });
		expect(seen[0].headers.Authorization).toBe('DPoP tok');
		expect(typeof proofs.calls[0].ath).toBe('string');
	});

	it('retries a nonce challenge once with a fresh proof', async () => {
		respond = (n) =>
			n === 1
				? json(400, { error: { code: 'use_dpop_nonce', message: 'nonce' } }, { 'DPoP-Nonce': 'nonce-1' })
				: json(200, { accountId: 'a' });
		await redeem('pending:handoff:s', { requestId: 'r', code: 'c', state: 's', verifier: 'v', remember: true }, 'csrf');
		expect(seen).toHaveLength(2);
		expect(proofs.calls[1].nonce).toBe('nonce-1');
		expect(seen[1].headers.DPoP).toBe('proof-2');
	});
});
