import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';

const ACCOUNT = '120792e5-d313-4c0e-aa94-4a4b00cab094';

const order = vi.hoisted(() => [] as string[]);

const keystore = vi.hoisted(() => ({
	opaqueStartAuth: vi.fn(),
	opaqueFinishAuth: vi.fn(),
	opaqueAbandonOperation: vi.fn(),
	opaqueCompleteLoginUnlock: vi.fn()
}));
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));

const api = vi.hoisted(() => ({ loginInit: vi.fn(), loginComplete: vi.fn() }));
vi.mock('$core/api/auth', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/api/auth')>()),
	...api
}));

const twofactor = vi.hoisted(() => ({ verify2faTotp: vi.fn() }));
vi.mock('$core/api/twofactor', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/api/twofactor')>()),
	...twofactor
}));

const dpop = vi.hoisted(() => ({
	slots: 0,
	pendingDpopSlot: vi.fn(),
	adoptDpopKey: vi.fn(),
	forgetDpopKey: vi.fn()
}));
vi.mock('$core/dpop/client', () => dpop);

const session = vi.hoisted(() => ({
	addSession: vi.fn(),
	setSession: vi.fn(),
	forgetSession: vi.fn(),
	loadProfile: vi.fn(),
	vaultOpened: vi.fn(),
	email: null
}));
vi.mock('$core/stores/session.svelte', () => ({ auth: session }));

const accounts = vi.hoisted(() => ({
	load: vi.fn(),
	byId: vi.fn(),
	upsert: vi.fn(),
	allocateSlot: vi.fn()
}));
vi.mock('$core/stores/accounts.svelte', () => ({ accounts }));
vi.mock('$core/keys/uid-sync', () => ({ syncAddressUids: async () => undefined }));
vi.mock('$platform', () => ({ platform: {} }));
vi.mock('$app/navigation', () => ({ refreshAll: vi.fn(), goto: vi.fn() }));

const { abandonTwoFactorLogin, performLogin, submitTwoFactorTotp, TwoFactorExpiredError, TwoFactorRejectedError } = await import('./perform-login');

const grant = {
	accountId: ACCOUNT,
	accessToken: 'bound-token',
	tokenType: 'DPoP' as const,
	expiresInSeconds: 900,
	encryptedPrivateKey: 'epk',
	wrappedMasterKey: 'wmk',
	masterKeyId: 'mk-1',
	scope: 'login' as const
};

function login() {
	return performLogin({ email: 'calloway@thelemail.test', password: 'pw' });
}

beforeEach(() => {
	order.length = 0;
	dpop.slots = 0;
	for (const fn of [
		...Object.values(keystore),
		...Object.values(api),
		...Object.values(twofactor),
		...Object.values(accounts),
		session.addSession,
		session.setSession,
		session.forgetSession,
		session.loadProfile,
		session.vaultOpened,
		dpop.pendingDpopSlot,
		dpop.adoptDpopKey,
		dpop.forgetDpopKey
	]) {
		fn.mockReset();
	}
	dpop.pendingDpopSlot.mockImplementation(() => `pending:${++dpop.slots}`);
	dpop.adoptDpopKey.mockImplementation(async (from: string, to: string) => {
		order.push(`adopt ${from} ${to}`);
	});
	session.addSession.mockImplementation(() => order.push('addSession'));
	keystore.opaqueStartAuth.mockResolvedValue({ operationId: 'op-1', ke1: 'ke1' });
	keystore.opaqueFinishAuth.mockResolvedValue({ ok: true, ke3: 'ke3' });
	keystore.opaqueCompleteLoginUnlock.mockResolvedValue({ ok: true });
	api.loginInit.mockResolvedValue({ challengeId: 'ch-1', accountId: ACCOUNT, ke2: 'ke2' });
	accounts.byId.mockReturnValue(null);
	accounts.allocateSlot.mockReturnValue(0);
});

describe('sign-in with a DPoP key', () => {
	it('signs the login with a fresh key and keeps it for the account', async () => {
		api.loginComplete.mockResolvedValue(grant);

		const outcome = await login();

		expect(outcome.status).toBe('complete');
		expect(api.loginComplete).toHaveBeenCalledWith(expect.objectContaining({ ke3: 'ke3' }), 'pending:1');
		expect(order).toEqual(['adopt pending:1 ' + ACCOUNT, 'addSession']);
		expect(session.addSession).toHaveBeenCalledWith('bound-token', 900, ACCOUNT, undefined, 'DPoP');
		expect(session.setSession).toHaveBeenCalledWith('bound-token', 900, ACCOUNT, 'DPoP');
		expect(dpop.forgetDpopKey).not.toHaveBeenCalled();
	});

	it('uses the same key for the second factor', async () => {
		api.loginComplete.mockResolvedValue({ twoFactor: { pendingToken: 'pt-1', methods: ['totp'], expiresInSeconds: 300 } });
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		expect(outcome.pending.dpopSlot).toBe('pending:1');

		twofactor.verify2faTotp.mockResolvedValue(grant);
		await submitTwoFactorTotp(outcome.pending, '123456');

		expect(twofactor.verify2faTotp).toHaveBeenCalledWith(expect.objectContaining({ code: '123456' }), 'pending:1');
		expect(order).toEqual(['adopt pending:1 ' + ACCOUNT, 'addSession']);
	});

	it('drops the key of an abandoned second factor', async () => {
		api.loginComplete.mockResolvedValue({ twoFactor: { pendingToken: 'pt-1', methods: ['totp'], expiresInSeconds: 300 } });
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');

		await abandonTwoFactorLogin(outcome.pending);

		expect(dpop.forgetDpopKey).toHaveBeenCalledWith('pending:1');
		expect(dpop.adoptDpopKey).not.toHaveBeenCalled();
	});

	it('drops the key when the login is refused', async () => {
		api.loginComplete.mockRejectedValue(new ApiCallError(401, null, 'HTTP 401'));

		await expect(login()).rejects.toBeInstanceOf(ApiCallError);

		expect(dpop.forgetDpopKey).toHaveBeenCalledWith('pending:1');
		expect(dpop.adoptDpopKey).not.toHaveBeenCalled();
	});

	it('drops the key once the second factor has expired but keeps it for a wrong code', async () => {
		api.loginComplete.mockResolvedValue({ twoFactor: { pendingToken: 'pt-1', methods: ['totp'], expiresInSeconds: 300 } });
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');

		twofactor.verify2faTotp.mockRejectedValueOnce(new ApiCallError(401, null, 'HTTP 401'));
		await expect(submitTwoFactorTotp(outcome.pending, '000000')).rejects.toBeInstanceOf(TwoFactorRejectedError);
		expect(dpop.forgetDpopKey).not.toHaveBeenCalled();

		twofactor.verify2faTotp.mockRejectedValueOnce(new ApiCallError(410, null, 'HTTP 410'));
		await expect(submitTwoFactorTotp(outcome.pending, '123456')).rejects.toBeInstanceOf(TwoFactorExpiredError);
		expect(dpop.forgetDpopKey).toHaveBeenCalledWith('pending:1');
		expect(dpop.adoptDpopKey).not.toHaveBeenCalled();
	});

	it('drops the key when the server answers with an unusable session', async () => {
		api.loginComplete.mockResolvedValue({ ...grant, masterKeyId: undefined });

		await expect(login()).rejects.toThrow();

		expect(dpop.forgetDpopKey).toHaveBeenCalledWith('pending:1');
		expect(dpop.adoptDpopKey).not.toHaveBeenCalled();
		expect(session.addSession).not.toHaveBeenCalled();
	});
});
