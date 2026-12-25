import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';
import type { HandoffRecord } from '$core/keystore/handoff/store';

const AUTH = 'https://auth.thelemail.test';
const REQUEST = '6f0f8a59-2c1d-4a1e-9b3b-0b6a3c5d7e11';
const STATE = 'c3RhdGU';
const ACCOUNT = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';

vi.mock('$core/products', () => ({
	currentProduct: 'app',
	productTarget: (audience: string) => (audience === 'auth' ? { audience, origin: AUTH } : null)
}));

const store = vi.hoisted(() => ({
	record: null as HandoffRecord | null,
	getRequest: vi.fn(),
	putRequest: vi.fn(async () => undefined),
	deleteRequest: vi.fn(async () => undefined)
}));
vi.mock('$core/keystore/handoff/store', () => ({
	getRequest: (...a: unknown[]) => store.getRequest(...a),
	putRequest: store.putRequest,
	deleteRequest: store.deleteRequest
}));

const api = vi.hoisted(() => ({
	bootstrap: vi.fn(async () => ({ csrfToken: 'csrf' })),
	redeem: vi.fn(),
	cancel: vi.fn(async () => undefined),
	acknowledge: vi.fn(),
	adoption: vi.fn(),
	productKeys: vi.fn(),
	productBundle: vi.fn()
}));
vi.mock('./api', () => api);

const dpop = vi.hoisted(() => ({ forgotten: [] as string[], adopted: [] as string[] }));
vi.mock('$core/dpop/client', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/dpop/client')>()),
	forgetDpopKey: vi.fn(async (slot: string) => {
		dpop.forgotten.push(slot);
	}),
	adoptDpopKey: vi.fn(async (from: string) => {
		dpop.adopted.push(from);
	})
}));

vi.mock('$core/keystore/handoff/envelope', () => ({ ecdhSecret: vi.fn() }));
vi.mock('$core/keystore/productkeys/manifests', () => ({ parseIdentityManifest: vi.fn() }));
vi.mock('$core/keystore/keystore-client', () => ({ keystore: { discardHandoff: vi.fn(async () => undefined) } }));
vi.mock('$core/stores/auth.svelte', () => ({ auth: { addSession: vi.fn() } }));
vi.mock('$core/stores/accounts.svelte', () => ({ accounts: { byId: () => undefined } }));

const { completeHandoff } = await import('./complete');

const SLOT = `pending:handoff:${STATE}`;
const fragment = `code=c&state=${STATE}&request=${REQUEST}&iss=${encodeURIComponent(AUTH)}`;

function record(over: Partial<HandoffRecord> = {}): HandoffRecord {
	return {
		requestId: REQUEST,
		privateKey: {} as CryptoKey,
		receiverPublicKey: new Uint8Array(65),
		verifier: 'v',
		state: STATE,
		descriptorDigest: 'd',
		clientId: 'web-mail',
		callback: `${window.location.origin}/auth/callback`,
		expectedAccountId: null,
		route: '/',
		remember: false,
		createdAt: Math.floor(Date.now() / 1000),
		expiresAt: Math.floor(Date.now() / 1000) + 600,
		...over
	};
}

beforeEach(() => {
	dpop.forgotten = [];
	dpop.adopted = [];
	store.getRequest.mockReset();
	store.getRequest.mockImplementation(async () => record());
	api.redeem.mockReset();
	sessionStorage.clear();
	sessionStorage.setItem(`thelemail-handoff:${REQUEST}`, STATE);
});

describe('finishing a handoff that fails', () => {
	it('drops the request key at once when the redemption is refused', async () => {
		api.redeem.mockRejectedValue(new ApiCallError(400, { error: { code: 'invalid_grant', message: 'invalid grant' } }, 'invalid grant'));
		await expect(completeHandoff(fragment)).rejects.toBeInstanceOf(ApiCallError);
		expect(api.redeem).toHaveBeenCalledWith(SLOT, expect.anything(), 'csrf');
		expect(dpop.forgotten).toEqual([SLOT]);
		expect(dpop.adopted).toEqual([]);
	});

	it('drops the request key when the stored request has run out', async () => {
		store.getRequest.mockImplementation(async () => record({ expiresAt: Math.floor(Date.now() / 1000) - 3600 }));
		await expect(completeHandoff(fragment)).rejects.toMatchObject({ code: 'restart' });
		expect(api.redeem).not.toHaveBeenCalled();
		expect(dpop.forgotten).toEqual([SLOT]);
	});

	it('drops the request key when the session is for another account', async () => {
		store.getRequest.mockImplementation(async () => record({ expectedAccountId: ACCOUNT }));
		api.redeem.mockResolvedValue({
			accountId: '0b8f9a52-3c1d-4e6f-8a7b-9c0d1e2f3a4b',
			sessionId: 's',
			accessToken: 't',
			tokenType: 'DPoP',
			expiresIn: 600,
			adoptBy: new Date(Date.now() + 60_000).toISOString(),
			envelope: '',
			serverHalf: null
		});
		await expect(completeHandoff(fragment)).rejects.toMatchObject({ code: 'account' });
		expect(dpop.forgotten).toEqual([SLOT]);
		expect(dpop.adopted).toEqual([]);
	});

	it('leaves the key alone for a callback this tab did not start', async () => {
		sessionStorage.setItem(`thelemail-handoff:${REQUEST}`, 'other');
		await expect(completeHandoff(fragment)).rejects.toMatchObject({ code: 'restart' });
		expect(dpop.forgotten).toEqual([]);
	});
});
