import { describe, it, expect, vi, beforeEach } from 'vitest';

const refreshSession = vi.fn();

vi.mock('$core/api/auth', () => ({
	refreshSession: (...a: unknown[]) => refreshSession(...a),
	logout: vi.fn(),
	logoutAll: vi.fn(),
	getMe: vi.fn(),
	getPersistentHalf: vi.fn()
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
import { ApiCallError } from '$core/api/types';

let seq = 0;
function freshId(): string {
	seq += 1;
	return `acc-dpop-${seq}`;
}

const proofRejected = () =>
	new ApiCallError(400, { error: { code: 'invalid_dpop_proof', message: 'invalid DPoP proof' } }, 'invalid DPoP proof');
const keyMismatch = () =>
	new ApiCallError(401, { error: { code: 'invalid_credentials', message: 'invalid DPoP key binding' } }, 'invalid DPoP key binding');

describe('sender-constrained sessions', () => {
	beforeEach(() => {
		refreshSession.mockReset();
		auth.registerSessionRecovery(null);
	});

	it('keeps the token type that minted each token', async () => {
		const id = freshId();
		refreshSession.mockResolvedValue({ accessToken: 'bound', tokenType: 'DPoP', expiresInSeconds: 3600, accountId: id });
		expect(await auth.tryRefresh(id)).toBe(true);
		expect(auth.getTokenType(id)).toBe('DPoP');
		refreshSession.mockResolvedValue({ accessToken: 'plain', tokenType: 'Bearer', expiresInSeconds: 3600, accountId: id });
		expect(await auth.tryRefresh(id)).toBe(true);
		expect(auth.getTokenType(id)).toBe('Bearer');
		auth.addSession('legacy', 3600, id);
		expect(auth.getTokenType(id)).toBe('Bearer');
	});

	it('signs out cleanly when the refresh is refused for another key', async () => {
		const id = freshId();
		refreshSession.mockRejectedValue(keyMismatch());
		expect(await auth.tryRefresh(id)).toBe(false);
		expect(refreshSession).toHaveBeenCalledTimes(1);
		expect(auth.sessionLost(id)).toBe(true);
		expect(await auth.tryRefresh(id)).toBe(false);
		expect(refreshSession).toHaveBeenCalledTimes(1);
	});

	it('tries one fresh proof before giving up on a rejected one', async () => {
		const id = freshId();
		refreshSession.mockRejectedValueOnce(proofRejected()).mockResolvedValueOnce({
			accessToken: 'bound',
			tokenType: 'DPoP',
			expiresInSeconds: 3600,
			accountId: id
		});
		expect(await auth.tryRefresh(id)).toBe(true);
		expect(refreshSession).toHaveBeenCalledTimes(2);
		expect(auth.sessionLost(id)).toBe(false);
	});

	it('treats a proof that keeps being rejected as a lost session', async () => {
		const id = freshId();
		refreshSession.mockRejectedValue(proofRejected());
		expect(await auth.tryRefresh(id)).toBe(false);
		expect(refreshSession).toHaveBeenCalledTimes(2);
		expect(auth.sessionLost(id)).toBe(true);
	});
});
