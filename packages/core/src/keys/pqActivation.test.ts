import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '$core/api/types';

const h = vi.hoisted(() => ({
	hooks: [] as { profileLoaded?: (me: unknown) => void; vaultOpened?: (id: string) => void }[],
	mailOnly: false,
	status: { accountId: 'acc-1', unlocked: true, authScheme: 'opaque_v1', mailOnly: false },
	pqLocal: false,
	add: vi.fn(),
	loadProfile: vi.fn(async () => true),
	loadKeys: vi.fn(async () => undefined)
}));

vi.mock('$core/stores/session.svelte', () => ({
	auth: {
		attach: (hook: (typeof h.hooks)[number]) => h.hooks.push(hook),
		mailOnlyFor: () => h.mailOnly,
		loadProfile: h.loadProfile
	}
}));
vi.mock('$core/products', () => ({ isProductVault: false }));
vi.mock('$core/stores/accountKeys.svelte', () => ({ accountKeys: { load: h.loadKeys } }));
vi.mock('$core/keystore/keystore-client', () => ({
	keystore: {
		status: async () => ({ accounts: [h.status] }),
		getPublicKey: async () => (h.pqLocal ? { ok: true, fingerprint: new Uint8Array(32), publicKeyArmored: 'pq' } : { ok: false, code: 'no_key' })
	}
}));
vi.mock('$core/api/addresses', () => ({
	listMyAddresses: async () => ({
		addresses: [
			{ email: 'alias@thelemail.test', isPrimary: false },
			{ email: 'nora@thelemail.test', isPrimary: true }
		]
	})
}));
vi.mock('./pqKey', () => ({ addPostQuantumKey: (...a: unknown[]) => h.add(...a) }));

import { ApiCallError } from '$core/api/types';
import { attachPostQuantumActivation, postQuantumReady, turnOnPostQuantum } from './pqActivation';

attachPostQuantumActivation();

function me(fields: Partial<MeResponse> = {}): MeResponse {
	return {
		accountId: 'acc-1',
		email: 'nora@thelemail.test',
		fullName: 'Nora',
		status: 'active',
		createdAt: '2026-01-01T00:00:00Z',
		keyFingerprint: 'ab'.repeat(32),
		keyVersion: 1,
		mailWriteProfile: 'mail-classic-v1',
		...fields
	};
}

function apiError(status: number, code: string): ApiCallError {
	return new ApiCallError(status, { error: { code, message: code } }, code);
}

async function profileLoaded(m: MeResponse) {
	for (const hook of h.hooks) hook.profileLoaded?.(m);
	await vi.waitFor(() => undefined);
	await new Promise((r) => setTimeout(r, 0));
}

describe('post-quantum activation', () => {
	beforeEach(() => {
		h.add.mockReset();
		h.loadProfile.mockClear();
		h.loadKeys.mockClear();
		h.mailOnly = false;
		h.pqLocal = false;
		h.status = { accountId: `acc-${Math.random()}`, unlocked: true, authScheme: 'opaque_v1', mailOnly: false };
	});

	it('is ready only for an admitted classical account', () => {
		expect(postQuantumReady(me())).toBe(true);
		expect(postQuantumReady(me({ pqAdmissionBlocker: 'not_admitted' }))).toBe(false);
		expect(postQuantumReady(me({ mailWriteProfile: 'mail-pq-v1' }))).toBe(false);
		expect(postQuantumReady(me({ pqKeyFingerprint: 'cd'.repeat(32) }))).toBe(false);
	});

	it('adds the key on its own after sign-in, without asking for the password again', async () => {
		h.add.mockResolvedValue({ ok: true, fingerprintHex: 'cd'.repeat(32) });
		await profileLoaded(me({ accountId: h.status.accountId }));
		await vi.waitFor(() => expect(h.add).toHaveBeenCalledTimes(1));
		expect(h.add).toHaveBeenCalledWith(h.status.accountId, ['nora@thelemail.test', 'alias@thelemail.test'], { skipReauth: true });
		await vi.waitFor(() => expect(h.loadProfile).toHaveBeenCalledWith(h.status.accountId));
	});

	it('does nothing while the account is not admitted', async () => {
		await profileLoaded(me({ accountId: h.status.accountId, pqAdmissionBlocker: 'device_outdated' }));
		expect(h.add).not.toHaveBeenCalled();
	});

	it('leaves accounts whose keys change only at the account origin alone', async () => {
		h.mailOnly = true;
		await profileLoaded(me({ accountId: h.status.accountId }));
		expect(h.add).not.toHaveBeenCalled();
	});

	it('stops after a sign-in that is too old, and the settings button asks for the password', async () => {
		const id = h.status.accountId;
		h.add.mockRejectedValue(apiError(401, 'reauthentication_required'));
		await profileLoaded(me({ accountId: id }));
		await vi.waitFor(() => expect(h.add).toHaveBeenCalledTimes(1));
		await profileLoaded(me({ accountId: id }));
		expect(h.add).toHaveBeenCalledTimes(1);
		h.add.mockResolvedValue({ ok: true, fingerprintHex: 'cd'.repeat(32) });
		expect(await turnOnPostQuantum(id)).toBe('switched');
		expect(h.add).toHaveBeenLastCalledWith(id, expect.any(Array), { skipReauth: false });
	});

	it('picks up a key another device added first', async () => {
		h.add.mockRejectedValue(apiError(409, 'conflict'));
		expect(await turnOnPostQuantum(h.status.accountId)).toBe('switched');
		expect(h.loadKeys).toHaveBeenCalledWith(h.status.accountId);
	});

	it('reports a rollout that stopped meanwhile', async () => {
		h.add.mockRejectedValue(apiError(422, 'key_rotation_unavailable'));
		expect(await turnOnPostQuantum(h.status.accountId)).toBe('blocked');
		expect(h.loadProfile).toHaveBeenCalledWith(h.status.accountId);
	});

	it('does not add a second key when this device already holds one', async () => {
		h.pqLocal = true;
		expect(await turnOnPostQuantum(h.status.accountId)).toBe('switched');
		expect(h.add).not.toHaveBeenCalled();
	});
});
