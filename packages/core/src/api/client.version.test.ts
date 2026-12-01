import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/env/public', () => ({
	PUBLIC_API_BASE_URL: 'https://api.test',
	PUBLIC_SUBMISSION_BASE_URL: 'https://submit.test'
}));
vi.mock('$app/env', () => ({ version: '0.53.0' }));
vi.mock('$platform', () => ({ platform: {} }));
vi.mock('$core/realtime/device', () => ({ deviceId: () => 'device-1' }));

import { apiFetch, registerAuthRouter, registerTransport, submissionFetch } from './client';
import { ApiCallError } from './types';
import { clientUpdate, isClientUpdateRequired } from '$core/stores/clientUpdate.svelte';

const transport = vi.fn();

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
	transport.mockReset();
	clientUpdate.required = false;
	registerTransport(transport);
	registerAuthRouter({
		currentAccountId: () => 'acct-1',
		getAccessToken: () => 'tok-1',
		onUnauthorized: async () => false
	});
});

describe('client version', () => {
	it('reports the build version on api and submission requests', async () => {
		transport.mockImplementation(async () => json(200, {}));

		await apiFetch('/v1/accounts/lookup', { method: 'POST', body: { email: 'a@thelemail.test' } });
		await submissionFetch('/v1/messages', { method: 'POST', body: {} });

		for (const [, init] of transport.mock.calls) {
			expect(init.headers['X-Client-Version']).toBe('0.53.0');
		}
	});

	it('flags the client as outdated when the server refuses the build', async () => {
		transport.mockResolvedValue(
			json(426, { error: { code: 'client_update_required', message: 'update' } })
		);

		const err = await submissionFetch('/v1/messages', { method: 'POST', body: {} }).catch((e) => e);

		expect(err).toBeInstanceOf(ApiCallError);
		expect(isClientUpdateRequired(err)).toBe(true);
		expect(clientUpdate.required).toBe(true);
	});

	it('leaves the flag alone for other refusals', async () => {
		transport.mockResolvedValue(json(402, { error: { code: 'upgrade_required', message: 'plan' } }));

		const err = await apiFetch('/v1/messages', { method: 'POST', body: {} }).catch((e) => e);

		expect(isClientUpdateRequired(err)).toBe(false);
		expect(clientUpdate.required).toBe(false);
	});
});
