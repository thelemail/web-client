import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';

const ACCOUNT = '5b0d1f8e-6a43-4c3e-9f1a-2c7d0e4b8a61';

vi.mock('$core/products', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/products')>()),
	isAuthOrigin: true
}));

const keystore = vi.hoisted(() => ({
	opaqueStartAuth: vi.fn(),
	opaqueFinishAuth: vi.fn(),
	opaqueAbandonOperation: vi.fn(),
	opaqueCompleteLoginUnlock: vi.fn(),
	prepareLogin: vi.fn(),
	verifyLoginProof: vi.fn(),
	completeLoginUnlock: vi.fn(),
	abandonLogin: vi.fn(),
	enrollPersistent: vi.fn(),
	lock: vi.fn()
}));
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));

const api = vi.hoisted(() => ({
	loginInit: vi.fn(),
	loginComplete: vi.fn(),
	logout: vi.fn()
}));
vi.mock('$core/api/auth', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/api/auth')>()),
	...api
}));

const migrations = vi.hoisted(() => ({
	migrateAtLogin: vi.fn(),
	completeCredentialMigration: vi.fn(),
	abandonCredentialMigration: vi.fn()
}));
vi.mock('$core/auth/credential-migration', () => migrations);

const twofactor = vi.hoisted(() => ({ verify2faTotp: vi.fn() }));
vi.mock('$core/api/twofactor', async (importOriginal) => ({
	...(await importOriginal<typeof import('$core/api/twofactor')>()),
	...twofactor
}));

const session = vi.hoisted(() => ({
	addSession: vi.fn(),
	forgetSession: vi.fn(),
	setSession: vi.fn(),
	vaultOpened: vi.fn(),
	loadProfile: vi.fn(),
	email: 'm@thelemail.com'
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

const { abandonTwoFactorLogin, performLogin, skipCredentialUpgrade, submitTwoFactorTotp, upgradeSkippable } = await import('./perform-login');

const srpInit = { challengeId: 'ch-srp', salt: 'srp-salt', modulus: 'mod', serverPublicEphemeral: 'B' };
const opaqueInit = { challengeId: 'ch-opaque', accountId: ACCOUNT, ke2: 'ke2' };

const srpGrant = {
	accountId: ACCOUNT,
	accessToken: 'srp-token',
	tokenType: 'Bearer',
	expiresInSeconds: 3600,
	serverProof: 'M2',
	encryptedPrivateKey: 'srp-epk',
	keySalt: 'key-salt',
	credentialMigration: { kind: 'srp_to_opaque', grant: 'offer', ttlSeconds: 600 }
};

const opaqueGrant = {
	accountId: ACCOUNT,
	accessToken: 'opaque-token',
	tokenType: 'Bearer',
	expiresInSeconds: 3600,
	encryptedPrivateKey: 'epk',
	wrappedMasterKey: 'wmk',
	masterKeyId: 'mk',
	opaqueParamsVersion: 1
};

const reregister = { kind: 'opaque_reregister', grant: 'offer', ttlSeconds: 600 };

const twoFactor = { pendingToken: 'pending', methods: ['totp'], expiresInSeconds: 300 };

function login() {
	return performLogin({ email: 'm@thelemail.com', password: 'pw' });
}

beforeEach(() => {
	for (const group of [keystore, api, twofactor, accounts, migrations]) {
		for (const fn of Object.values(group)) fn.mockReset();
	}
	for (const fn of [session.addSession, session.forgetSession, session.setSession, session.loadProfile]) {
		fn.mockReset();
	}
	let ops = 0;
	keystore.opaqueStartAuth.mockImplementation(async () => ({ operationId: `op-${++ops}`, ke1: 'ke1' }));
	keystore.opaqueFinishAuth.mockResolvedValueOnce({ ok: false, code: 'invalid_credentials' }).mockResolvedValue({ ok: true, ke3: 'ke3' });
	keystore.opaqueAbandonOperation.mockResolvedValue(undefined);
	keystore.opaqueCompleteLoginUnlock.mockResolvedValue({ ok: true, accountId: ACCOUNT, email: 'm@thelemail.com' });
	keystore.prepareLogin.mockResolvedValue({ clientPublicEphemeral: 'A', clientProof: 'M1' });
	keystore.verifyLoginProof.mockResolvedValue({ ok: true });
	keystore.completeLoginUnlock.mockResolvedValue({ ok: true, accountId: ACCOUNT, email: 'm@thelemail.com' });
	keystore.lock.mockResolvedValue(undefined);
	api.loginInit.mockImplementation(async (req: { ke1?: string }) => (req.ke1 ? opaqueInit : srpInit));
	api.loginComplete.mockImplementation(async (req: { ke3?: string }) => (req.ke3 ? opaqueGrant : srpGrant));
	api.logout.mockResolvedValue(undefined);
	migrations.migrateAtLogin.mockResolvedValue({ status: 'complete' });
	migrations.completeCredentialMigration.mockResolvedValue(undefined);
	migrations.abandonCredentialMigration.mockResolvedValue(undefined);
	accounts.load.mockResolvedValue(undefined);
	accounts.byId.mockReturnValue({ accountId: ACCOUNT, slot: 0, email: 'm@thelemail.com' });
	accounts.upsert.mockResolvedValue(undefined);
});

const complete = { status: 'complete', result: { accountId: ACCOUNT, slot: 0 } };
const factorNeeded = { status: 'twoFactorRequired', pending: { twoFactor } };

function acceptOpaque(grant: object) {
	keystore.opaqueFinishAuth.mockReset().mockResolvedValue({ ok: true, ke3: 'ke3' });
	api.loginComplete.mockResolvedValue(grant);
}

describe('an SRP account signing in on the auth origin', () => {
	it('upgrades on the same session, in one sign-in', async () => {
		expect(await login()).toEqual(complete);
		expect(migrations.migrateAtLogin).toHaveBeenCalledWith({ accountId: ACCOUNT, password: 'pw' }, srpGrant.credentialMigration);
		expect(session.addSession).toHaveBeenCalledTimes(1);
		expect(session.setSession).toHaveBeenCalledWith('srp-token', 3600, ACCOUNT, 'Bearer');
		expect(api.logout).not.toHaveBeenCalled();
		expect(keystore.lock).not.toHaveBeenCalled();
		for (const [req] of api.loginInit.mock.calls) expect(req).toMatchObject({ credentialMigrations: true });
	});

	it('asks for the second factor of the new credential before it opens the session', async () => {
		api.loginComplete.mockResolvedValue({ ...srpGrant, twoFactor, accessToken: undefined });
		migrations.migrateAtLogin.mockResolvedValue(factorNeeded);
		const first = await login();
		if (first.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		twofactor.verify2faTotp.mockResolvedValueOnce(srpGrant).mockResolvedValueOnce({ scope: 'migration_target', targetProof: 'proof' });
		const second = await submitTwoFactorTotp(first.pending, '123456');
		if (second.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		expect(upgradeSkippable(second.pending)).toBe(false);
		expect(session.setSession).not.toHaveBeenCalled();
		expect(await submitTwoFactorTotp(second.pending, '654321')).toEqual(complete);
		expect(migrations.completeCredentialMigration).toHaveBeenCalledWith(factorNeeded.pending, 'proof');
	});

	it.each([
		['the upgrade fails', () => migrations.migrateAtLogin.mockRejectedValue(new ApiCallError(409, null, 'conflict'))],
		['the server offers none', () => api.loginComplete.mockResolvedValue({ ...srpGrant, credentialMigration: undefined })]
	])('stops with an empty vault and no session when %s', async (_, arrange) => {
		arrange();
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await expect(login()).rejects.toThrow();
		expect(keystore.lock).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(api.logout).toHaveBeenCalledWith(ACCOUNT);
		expect(session.forgetSession).toHaveBeenCalledWith(ACCOUNT);
		expect(session.setSession).not.toHaveBeenCalled();
	});

	it('reports a wrong password through the server, not the vault', async () => {
		api.loginComplete.mockRejectedValue(new ApiCallError(401, null, 'invalid credentials'));
		await expect(login()).rejects.toMatchObject({ status: 401 });
		expect(keystore.completeLoginUnlock).not.toHaveBeenCalled();
		expect(keystore.abandonLogin).toHaveBeenCalled();
	});
});

describe('an OPAQUE account under an older server key', () => {
	it('never lets a failed registration block the sign-in', async () => {
		acceptOpaque({ ...opaqueGrant, credentialMigration: reregister });
		migrations.migrateAtLogin.mockRejectedValue(new ApiCallError(500, null, 'down'));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await login()).toEqual(complete);
		expect(keystore.lock).not.toHaveBeenCalled();
	});

	it('signs in without the change when the second factor is skipped', async () => {
		acceptOpaque({ ...opaqueGrant, credentialMigration: reregister });
		migrations.migrateAtLogin.mockResolvedValue(factorNeeded);
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		expect(upgradeSkippable(outcome.pending)).toBe(true);
		expect(await skipCredentialUpgrade(outcome.pending)).toEqual(complete);
		expect(migrations.abandonCredentialMigration).toHaveBeenCalledWith(factorNeeded.pending);
	});

	it('does nothing when the server offers no change', async () => {
		acceptOpaque(opaqueGrant);
		expect(await login()).toEqual(complete);
		expect(migrations.migrateAtLogin).not.toHaveBeenCalled();
	});
});

describe('abandoning a held second factor', () => {
	it('drops the operation of an ordinary login', async () => {
		acceptOpaque({ twoFactor });
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		await abandonTwoFactorLogin(outcome.pending);
		expect(keystore.opaqueAbandonOperation).toHaveBeenCalledWith({ operationId: 'op-1' });
		expect(api.logout).not.toHaveBeenCalled();
	});

	it('cancels a required upgrade and retires its session', async () => {
		migrations.migrateAtLogin.mockResolvedValue(factorNeeded);
		const outcome = await login();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		await abandonTwoFactorLogin(outcome.pending);
		expect(migrations.abandonCredentialMigration).toHaveBeenCalledWith(factorNeeded.pending);
		expect(api.logout).toHaveBeenCalledWith(ACCOUNT);
		expect(keystore.lock).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(session.setSession).not.toHaveBeenCalled();
	});
});
