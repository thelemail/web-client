import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';
import { memoryStorage } from './memory-storage.fixture';

vi.stubGlobal('localStorage', memoryStorage());

const ACCOUNT = '5b0d1f8e-6a43-4c3e-9f1a-2c7d0e4b8a61';
const MIGRATION = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';
const NOTE = `thelemail:master-key-replacement:${ACCOUNT}`;
const JOURNAL = `thelemail:credential-migration:${ACCOUNT}`;

const keystore = vi.hoisted(() => ({
	credentialTargetStart: vi.fn(),
	credentialEnrollStart: vi.fn(),
	credentialTargetAbandon: vi.fn(),
	rotationStage: vi.fn(),
	rotationVerify: vi.fn(),
	rotationCommit: vi.fn(),
	opaqueStartAuth: vi.fn(),
	opaqueFinishAuth: vi.fn(),
	opaqueAbandonOperation: vi.fn(),
	invalidatePersistedVault: vi.fn(),
	enrollPersistent: vi.fn(),
	status: vi.fn(),
	lock: vi.fn()
}));
const api = vi.hoisted(() => ({
	startMasterKeyReplacement: vi.fn(),
	registerMigrationTarget: vi.fn(),
	stageMasterKey: vi.fn(),
	targetLoginInit: vi.fn(),
	targetLoginComplete: vi.fn(),
	getStagedMasterKey: vi.fn(),
	proveCredential: vi.fn(),
	activateCredential: vi.fn(),
	getCredentialMigration: vi.fn(),
	cancelCredentialMigration: vi.fn()
}));
const session = vi.hoisted(() => ({ getPersistentHalf: vi.fn() }));
const heads = vi.hoisted(() => ({ ensureCurrentHead: vi.fn(), successorState: vi.fn() }));
const me = vi.hoisted(() => ({ listMyKeys: vi.fn() }));
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));
vi.mock('$core/api/credentialMigrations', () => api);
vi.mock('$core/api/auth', () => session);
vi.mock('$core/api/me', () => me);
vi.mock('$core/api/productKeys', () => ({ getCryptoState: vi.fn() }));
vi.mock('$core/auth/product-keys', () => heads);
vi.mock('$core/auth/require-account-head', () => ({ requireAccountHead: vi.fn(async () => undefined) }));
vi.mock('$core/products', async (importOriginal) => ({ ...(await importOriginal<typeof import('$core/products')>()), isAuthOrigin: true }));
vi.mock('$core/keys/uid-sync', () => ({ withKeyLock: (_: string, work: () => unknown) => work() }));

const { abandonReplacement, completeReplacement, replaceMasterKey } = await import('./master-key');
const { resumeCredentialMigration, settleReplacement } = await import('./credential-migration');

const migration = { migrationId: MIGRATION, operationId: 'op', kind: 'amk_rotation', state: 'open' };
const inState = (state: string) => ({ ...migration, state });
const proof = { migrationId: MIGRATION, grant: 'proof-grant', ttlSeconds: 120, challenge: 'challenge' };
const lost = () => new ApiCallError(503, null, 'unavailable');
const steps: string[] = [];
const replace = () => replaceMasterKey({ accountId: ACCOUNT, password: 'secret', phrase: 'the words', onStep: (s) => steps.push(s) });

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	steps.length = 0;
	sessionStorage.clear();
	localStorage.clear();
	for (const group of [keystore, api, heads, session, me]) for (const fn of Object.values(group)) fn.mockReset().mockResolvedValue(undefined);
	keystore.credentialTargetStart.mockResolvedValue({ ok: true, operationId: 'reg-password', registrationRequest: 'req-password' });
	keystore.credentialEnrollStart.mockResolvedValue({ ok: true, operationId: 'reg-words', registrationRequest: 'req-words' });
	keystore.rotationStage.mockResolvedValue({ ok: true, staged: 'built' });
	keystore.rotationVerify.mockResolvedValue({ ok: true, proof: 'proof', signature: 'sig' });
	keystore.rotationCommit.mockResolvedValue({ ok: true, persisted: true });
	keystore.opaqueStartAuth.mockImplementation(async (secret: object) => ('phrase' in secret ? { operationId: 'login-words', ke1: 'ke1-words' } : { operationId: 'login-password', ke1: 'ke1-password' }));
	keystore.opaqueFinishAuth.mockResolvedValue({ ok: true, ke3: 'ke3' });
	keystore.status.mockResolvedValue({ accounts: [{ accountId: ACCOUNT, hasPersistent: true }] });
	api.startMasterKeyReplacement.mockResolvedValue({ migration, sourceRecordHash: 'src', headRequired: true, migrationGrant: 'grant' });
	api.registerMigrationTarget.mockImplementation(async (_m: string, _g: string, request: string) => ({ registrationResponse: `answer to ${request}` }));
	api.targetLoginInit.mockResolvedValue({ challengeId: 'ch', ke2: 'ke2' });
	api.targetLoginComplete.mockImplementation(async (...args: string[]) => (args[4] === 'recovery' ? { recoveryProved: true } : { targetProof: proof }));
	api.getStagedMasterKey.mockResolvedValue({ staged: 'returned' });
	api.activateCredential.mockResolvedValue(inState('active'));
	api.cancelCredentialMigration.mockResolvedValue(inState('abandoned'));
	heads.successorState.mockResolvedValue({ scope: {} });
	me.listMyKeys.mockResolvedValue({
		keys: [
			{ keyVersion: 1 },
			{ keyVersion: 2, encryptedPrivateKey: 'two' },
			{ scope: 'internal-pq', keyVersion: 1, encryptedPrivateKey: 'pq' }
		]
	});
	session.getPersistentHalf.mockResolvedValue({ serverHalf: 'fresh' });
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('replacing the master key', () => {
	it('proves the words, then the password, over what the server returned, and commits last', async () => {
		await expect(replace()).resolves.toEqual({ status: 'complete' });
		expect(steps).toEqual(['staging', 'proving', 'activating']);
		expect(keystore.rotationStage).toHaveBeenCalledWith(
			expect.objectContaining({
				password: { operationId: 'reg-password', registrationResponse: 'answer to req-password' },
				recovery: { operationId: 'reg-words', registrationResponse: 'answer to req-words' },
				keys: [
					{ scope: 'external', keyVersion: 2, encryptedPrivateKey: 'two' },
					{ scope: 'internal-pq', keyVersion: 1, encryptedPrivateKey: 'pq' }
				]
			})
		);
		expect(api.targetLoginInit.mock.calls.map((c) => c[3])).toEqual(['recovery', 'password']);
		expect(keystore.rotationVerify).toHaveBeenCalledWith(expect.objectContaining({ operationId: 'login-password', recoveryOperationId: 'login-words', staged: 'returned' }));
		expect(api.activateCredential.mock.invocationCallOrder[0]).toBeLessThan(keystore.rotationCommit.mock.invocationCallOrder[0]);
		expect(keystore.enrollPersistent).toHaveBeenCalledWith({ accountId: ACCOUNT, serverHalf: 'fresh' });
		expect(keystore.lock).not.toHaveBeenCalled();
		expect([localStorage.getItem(NOTE), sessionStorage.getItem(JOURNAL)]).toEqual([null, null]);
	});

	it.each([
		['the words are not proved', () => api.targetLoginComplete.mockResolvedValue({ targetProof: proof })],
		['the returned state does not prove', () => keystore.rotationVerify.mockResolvedValue({ ok: false, code: 'rejected', message: 'keys' })],
		['the stage is refused', () => keystore.rotationStage.mockResolvedValue({ ok: false, code: 'rejected', message: 'keys' })]
	])('cancels and never activates when %s', async (_, arrange) => {
		arrange();
		await expect(replace()).rejects.toMatchObject({ reason: 'refused' });
		expect(api.activateCredential).not.toHaveBeenCalled();
		expect(api.cancelCredentialMigration).toHaveBeenCalledWith(ACCOUNT, MIGRATION);
		expect(keystore.rotationCommit).not.toHaveBeenCalled();
		expect(localStorage.getItem(NOTE)).toBeNull();
	});

	it('waits for the second factor of the password login', async () => {
		api.targetLoginComplete.mockImplementation(async (...args: string[]) =>
			args[4] === 'recovery' ? { recoveryProved: true } : { twoFactor: { pendingToken: 'pending', expiresInSeconds: 300, methods: ['totp'] } }
		);
		const outcome = await replace();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		expect(api.activateCredential).not.toHaveBeenCalled();
		await completeReplacement(outcome.pending, proof);
		expect(keystore.rotationCommit).toHaveBeenCalledOnce();

		const second = await replace();
		if (second.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		await abandonReplacement(second.pending);
		for (const operationId of ['login-password', 'login-words']) expect(keystore.opaqueAbandonOperation).toHaveBeenCalledWith({ operationId });
		expect(api.cancelCredentialMigration).toHaveBeenCalledOnce();
	});

	it('locks this device when it cannot take the new key', async () => {
		keystore.rotationCommit.mockResolvedValue({ ok: false, code: 'no_pending_operation' });
		await expect(replace()).resolves.toEqual({ status: 'complete' });
		expect(keystore.invalidatePersistedVault).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(keystore.lock).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(keystore.enrollPersistent).not.toHaveBeenCalled();
	});

	it('remembers nothing on a device that was not remembered or could not store the key', async () => {
		keystore.status.mockResolvedValue({ accounts: [{ accountId: ACCOUNT, hasPersistent: false }] });
		await replace();
		keystore.status.mockResolvedValue({ accounts: [{ accountId: ACCOUNT, hasPersistent: true }] });
		keystore.rotationCommit.mockResolvedValue({ ok: true, persisted: false });
		await replace();
		expect(keystore.enrollPersistent).not.toHaveBeenCalled();
		expect(keystore.invalidatePersistedVault).toHaveBeenCalledOnce();
	});
});

describe('a replacement whose end was not seen', () => {
	beforeEach(async () => {
		api.activateCredential.mockRejectedValue(lost());
		await expect(replace()).rejects.toMatchObject({ reason: 'unknown_outcome' });
		expect(api.cancelCredentialMigration).not.toHaveBeenCalled();
		expect(localStorage.getItem(NOTE)).toBe(MIGRATION);
	});

	it('is taken by the same tab', async () => {
		api.getCredentialMigration.mockResolvedValue(inState('active'));
		await expect(resumeCredentialMigration(ACCOUNT)).resolves.toEqual({ kind: 'amk_rotation', active: true });
		expect(keystore.rotationCommit).toHaveBeenCalledWith({ accountId: ACCOUNT, migrationId: MIGRATION });
		await expect(settleReplacement(ACCOUNT)).resolves.toBe(false);
	});

	it('is taken by another tab, which never cancels a running one', async () => {
		sessionStorage.clear();
		api.getCredentialMigration.mockResolvedValue(inState('proven'));
		await expect(settleReplacement(ACCOUNT)).resolves.toBe(false);
		expect(api.cancelCredentialMigration).not.toHaveBeenCalled();
		api.getCredentialMigration.mockResolvedValue(inState('active'));
		await expect(settleReplacement(ACCOUNT)).resolves.toBe(true);
		expect(keystore.rotationCommit).toHaveBeenCalledOnce();
		expect(localStorage.getItem(NOTE)).toBeNull();
	});
});
