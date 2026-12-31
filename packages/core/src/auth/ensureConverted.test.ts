// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
	getCryptoState: vi.fn(),
	getProductCandidate: vi.fn(),
	putSecretBundle: vi.fn(),
	putProductBundle: vi.fn(),
	putProductManifest: vi.fn(),
	activateCryptoHead: vi.fn(),
	getProductBundle: vi.fn(),
	getProductKeys: vi.fn(),
	getSecretBundle: vi.fn()
}));
const keystore = vi.hoisted(() => ({ prepareProductKeys: vi.fn(), readProductKeys: vi.fn() }));
vi.mock('$core/api/productKeys', () => api);
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));
vi.mock('$core/api/me', () => ({ listMyKeys: vi.fn(async () => ({ keys: [] })) }));
vi.mock('$core/api/aliases', () => ({ listMyAliasKeys: vi.fn(async () => ({ keys: [] })) }));

import { ApiCallError } from '$core/api/types';
import { ensureConverted } from './product-keys';

const accountId = '5d2a8f3e-1c4b-4e7a-9f60-3b8d2c1e0a47';

function state(over: Record<string, unknown>) {
	return {
		features: { productKeys: true },
		head: null,
		scope: { keyHistoryRoot: '' },
		sessionEpoch: 1,
		credentials: [],
		slots: [],
		keys: [],
		bundles: [],
		history: { events: [], nextCursor: null },
		...over
	};
}

beforeEach(() => {
	for (const fn of [...Object.values(api), ...Object.values(keystore)]) fn.mockReset();
	api.getProductCandidate.mockRejectedValue(new ApiCallError(404, null, 'not found'));
});

describe('ensureConverted', () => {
	it('reports an account as not ready while product keys are off', async () => {
		api.getCryptoState.mockResolvedValue(state({ features: { productKeys: false } }));
		expect(await ensureConverted(accountId)).toBe(false);
		expect(keystore.prepareProductKeys).not.toHaveBeenCalled();
	});

	it('leaves an account that already has the new head alone', async () => {
		api.getCryptoState.mockResolvedValue(state({ head: { version: 2 } }));
		expect(await ensureConverted(accountId)).toBe(true);
		expect(keystore.prepareProductKeys).not.toHaveBeenCalled();
		expect(api.activateCryptoHead).not.toHaveBeenCalled();
	});

	it('starts the conversion for an account without the new head and writes nothing when the vault refuses', async () => {
		api.getCryptoState.mockResolvedValue(state({}));
		keystore.prepareProductKeys.mockResolvedValue({ ok: false, code: 'locked' });
		expect(await ensureConverted(accountId)).toBe(false);
		expect(keystore.prepareProductKeys).toHaveBeenCalledTimes(1);
		expect(keystore.prepareProductKeys.mock.calls[0][0].accountId).toBe(accountId);
		expect(api.putSecretBundle).not.toHaveBeenCalled();
		expect(api.activateCryptoHead).not.toHaveBeenCalled();
	});
});

describe('while a head is being published', () => {
	const bytes = (n: number) => new Uint8Array([n]);
	const manifest = { product: 'app', kind: 'data', revision: 1, page: 1, record: bytes(8), signature: bytes(9) };
	const pendingHead = { transitionId: 't', stateRevision: 1, headHash: '', state: 'publishing', reservedAt: '', delayed: false };
	const stop = { ok: false, code: 'locked' };

	beforeEach(() => {
		vi.useFakeTimers();
		keystore.prepareProductKeys.mockResolvedValue({
			ok: true,
			output: {
				secretBundles: [],
				productBundles: [],
				identityManifests: [],
				dataManifests: [manifest],
				activation: { head: bytes(1), mac: bytes(2), authoritySignature: bytes(3), legacySignature: bytes(4), authorityPublicKey: bytes(5), delegations: [] }
			}
		});
		api.activateCryptoHead.mockRejectedValue(new ApiCallError(409, { error: { code: 'crypto_head_pending', message: '' } } as never, 'pending'));
	});
	afterEach(() => vi.useRealTimers());

	function publish(head: string) {
		let polls = 0;
		api.getCryptoState.mockImplementation(async () => {
			if (api.activateCryptoHead.mock.calls.length === 0) return state({});
			return ++polls < 3 ? state({ pendingHead }) : state({ head: { version: 1, head } });
		});
	}

	it('uploads the data manifest only once its own head is active', async () => {
		publish('AQ==');
		const run = ensureConverted(accountId).catch(() => undefined);
		await vi.advanceTimersByTimeAsync(1000);
		expect(api.putProductManifest).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2000);
		await run;
		expect(api.putProductManifest).toHaveBeenCalledTimes(1);
		expect(api.activateCryptoHead).toHaveBeenCalledTimes(1);
	});

	it('drops its data manifest when another head won', async () => {
		publish('Ag==');
		const run = ensureConverted(accountId).catch(() => undefined);
		await vi.advanceTimersByTimeAsync(3000);
		await run;
		expect(api.putProductManifest).not.toHaveBeenCalled();
	});

	it('goes on with the head another device activated first', async () => {
		api.activateCryptoHead.mockRejectedValue(new ApiCallError(409, { error: { code: 'crypto_state_stale', message: '' } } as never, 'stale'));
		api.getCryptoState.mockImplementation(async () => state(api.activateCryptoHead.mock.calls.length ? { head: { version: 2, head: '' } } : {}));
		await expect(ensureConverted(accountId)).rejects.not.toBeInstanceOf(ApiCallError);
		expect(api.activateCryptoHead).toHaveBeenCalledTimes(1);
		expect(api.putProductManifest).not.toHaveBeenCalled();
	});

	it('reports a stale answer when no head was activated', async () => {
		api.activateCryptoHead.mockRejectedValue(new ApiCallError(409, { error: { code: 'crypto_state_stale', message: '' } } as never, 'stale'));
		api.getCryptoState.mockResolvedValue(state({}));
		await expect(ensureConverted(accountId)).rejects.toThrow('stale');
	});

	it('builds one head for two callers at once', async () => {
		keystore.prepareProductKeys.mockResolvedValue(stop);
		api.getCryptoState.mockResolvedValue(state({}));
		expect(await Promise.all([ensureConverted(accountId), ensureConverted(accountId)])).toEqual([false, false]);
		expect(keystore.prepareProductKeys).toHaveBeenCalledTimes(1);
	});

	it('builds nothing until the pending first head has settled', async () => {
		keystore.prepareProductKeys.mockResolvedValue(stop);
		api.getCryptoState.mockResolvedValueOnce(state({ pendingHead })).mockResolvedValueOnce(state({ pendingHead })).mockResolvedValueOnce(state({ pendingHead })).mockResolvedValue(state({}));
		const run = ensureConverted(accountId);
		await vi.advanceTimersByTimeAsync(500);
		expect(keystore.prepareProductKeys).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(await run).toBe(false);
		expect(keystore.prepareProductKeys).toHaveBeenCalledTimes(1);
	});

	it('opens mail on the active head while its successor is pending', async () => {
		api.getCryptoState.mockResolvedValue(state({ head: { version: 2 }, pendingHead }));
		expect(await ensureConverted(accountId)).toBe(true);
		expect(api.getProductKeys).not.toHaveBeenCalled();
	});
});
