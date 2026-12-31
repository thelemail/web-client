import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';

const ACCOUNT = '5b0d1f8e-6a43-4c3e-9f1a-2c7d0e4b8a61';
const MIGRATION = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';
const JOURNAL = `thelemail:credential-migration:${ACCOUNT}`;

const keystore = vi.hoisted(() => ({
	credentialTargetStart: vi.fn(),
	credentialUpgradeStart: vi.fn(),
	credentialEnrollStart: vi.fn(),
	credentialResetStart: vi.fn(),
	loadRecoveryKeys: vi.fn(),
	credentialTargetStage: vi.fn(),
	credentialTargetVerify: vi.fn(),
	credentialTargetCommit: vi.fn(),
	credentialTargetAbandon: vi.fn(),
	opaqueStartAuth: vi.fn(),
	opaqueFinishAuth: vi.fn(),
	opaqueAbandonOperation: vi.fn(),
	invalidatePersistedVault: vi.fn()
}));
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));

const api = vi.hoisted(() => ({
	startPasswordMigration: vi.fn(),
	startLoginMigration: vi.fn(),
	startRecoveryEnrolment: vi.fn(),
	startRecoveryReset: vi.fn(),
	getResetAccountState: vi.fn(),
	registerMigrationTarget: vi.fn(),
	stageCredential: vi.fn(),
	targetLoginInit: vi.fn(),
	targetLoginComplete: vi.fn(),
	getStagedCredential: vi.fn(),
	proveCredential: vi.fn(),
	activateCredential: vi.fn(),
	getCredentialMigration: vi.fn(),
	cancelCredentialMigration: vi.fn()
}));
vi.mock('$core/api/credentialMigrations', () => api);
vi.mock('$core/products', async (importOriginal) => ({ ...(await importOriginal<typeof import('$core/products')>()), isAuthOrigin: true }));
vi.mock('$core/auth/require-account-head', () => ({ requireAccountHead: vi.fn(async () => undefined) }));
const heads = vi.hoisted(() => ({ ensureCurrentHead: vi.fn(), successorState: vi.fn(), loadCommittedBundles: vi.fn(), committedBundles: vi.fn(), resetState: vi.fn() }));
vi.mock('$core/auth/product-keys', () => heads);
vi.mock('$core/keystore/productkeys/head', () => ({ parseHeadV2: vi.fn(() => ({})) }));
vi.mock('$core/api/productKeys', () => ({ getCryptoState: vi.fn() }));

const { abandonCredentialMigration, changePassword, completeCredentialMigration, enrollRecovery, migrateAtLogin, resetByRecovery, resumeCredentialMigration } = await import('./credential-migration');

const migration = { migrationId: MIGRATION, operationId: 'op', kind: 'password_change', state: 'open' };
const inState = (state: string, more = {}) => ({ ...migration, state, ...more });
const proof = { migrationId: MIGRATION, grant: 'proof-grant', ttlSeconds: 120, challenge: 'challenge' };
const staged = { opaqueRecord: 'record', wrappedMasterKey: 'wmk', masterKeyId: 'mk', opaqueParamsVersion: 1, head: 'head' };
const lost = () => new ApiCallError(503, null, 'unavailable');
const steps: string[] = [];
const change = () => changePassword({ accountId: ACCOUNT, password: 'new', onStep: (s) => steps.push(s) });

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	steps.length = 0;
	sessionStorage.clear();
	for (const group of [keystore, api, heads]) for (const fn of Object.values(group)) fn.mockReset();
	keystore.credentialTargetStart.mockResolvedValue({ ok: true, operationId: 'reg', registrationRequest: 'req' });
	keystore.credentialUpgradeStart.mockResolvedValue({ ok: true, operationId: 'reg', registrationRequest: 'req' });
	for (const start of [keystore.credentialEnrollStart, keystore.credentialResetStart]) start.mockResolvedValue({ ok: true, operationId: 'reg', registrationRequest: 'req' });
	keystore.loadRecoveryKeys.mockResolvedValue({ ok: true, failed: [], unverified: [] });
	keystore.credentialTargetStage.mockResolvedValue({ ok: true, staged });
	keystore.credentialTargetVerify.mockResolvedValue({ ok: true, proof: 'proof', signature: 'sig' });
	keystore.credentialTargetCommit.mockResolvedValue({ ok: true, persisted: true });
	keystore.credentialTargetAbandon.mockResolvedValue(undefined);
	keystore.opaqueStartAuth.mockResolvedValue({ operationId: 'login', ke1: 'ke1' });
	keystore.opaqueFinishAuth.mockResolvedValue({ ok: true, ke3: 'ke3' });
	keystore.opaqueAbandonOperation.mockResolvedValue(undefined);
	keystore.invalidatePersistedVault.mockResolvedValue(undefined);
	const started = { migration, sourceRecordHash: 'src', sourceWrapperHash: 'slot', headRequired: true, migrationGrant: 'grant', migrationGrantTtlSeconds: 600 };
	api.startPasswordMigration.mockResolvedValue(started);
	api.startLoginMigration.mockResolvedValue({ ...started, migration: { ...migration, kind: 'srp_to_opaque' }, headRequired: false });
	api.startRecoveryEnrolment.mockResolvedValue({ ...started, migration: { ...migration, kind: 'recovery_enroll' }, sourceRecordHash: '', sourceWrapperHash: undefined });
	api.startRecoveryReset.mockResolvedValue({ ...started, migration: { ...migration, kind: 'recovery_reset' }, removedRecordHash: 'kit', removedWrapperHash: 'kit-slot', removedKitId: 'kit-id' });
	api.getResetAccountState.mockResolvedValue({ keys: { currentVersion: 1, keys: [] } });
	api.registerMigrationTarget.mockResolvedValue({ registrationResponse: 'resp' });
	api.stageCredential.mockResolvedValue(inState('staged'));
	api.targetLoginInit.mockResolvedValue({ challengeId: 'ch', ke2: 'ke2', challengeTtlSeconds: 120 });
	api.targetLoginComplete.mockResolvedValue({ targetProof: proof });
	api.getStagedCredential.mockResolvedValue({ migration: inState('staged'), staged: { ...staged, wrappedMasterKey: 'returned' } });
	api.proveCredential.mockResolvedValue(inState('proven'));
	api.activateCredential.mockResolvedValue(inState('active'));
	api.cancelCredentialMigration.mockResolvedValue(inState('abandoned'));
	heads.successorState.mockResolvedValue({ scope: {} });
	heads.loadCommittedBundles.mockResolvedValue(['bundle']);
	heads.resetState.mockResolvedValue({ scope: {}, secretBundles: ['recovered'] });
	heads.committedBundles.mockImplementation(async (_head, bundles) => bundles);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('credential migration', () => {
	it('proves what the server returned before it activates, and commits last', async () => {
		await expect(change()).resolves.toEqual({ status: 'complete' });
		expect(steps).toEqual(['staging', 'proving', 'activating']);
		expect(keystore.credentialTargetStage).toHaveBeenCalledWith(expect.objectContaining({ successor: { scope: {} } }));
		expect(keystore.credentialTargetVerify).toHaveBeenCalledWith(
			expect.objectContaining({ operationId: 'login', staged: { ...staged, wrappedMasterKey: 'returned' }, secretBundles: ['bundle'], challenge: 'challenge' })
		);
		expect(api.proveCredential).toHaveBeenCalledWith(MIGRATION, 'proof-grant', 'proof', 'sig');
		expect(api.activateCredential).toHaveBeenCalledWith(MIGRATION, 'grant');
		expect(api.activateCredential.mock.invocationCallOrder[0]).toBeLessThan(keystore.credentialTargetCommit.mock.invocationCallOrder[0]);
		expect(sessionStorage.getItem(JOURNAL)).toBeNull();
	});

	it('cancels and never activates when the returned state does not prove', async () => {
		keystore.credentialTargetVerify.mockResolvedValue({ ok: false, code: 'rejected', message: 'wrapper' });
		await expect(change()).rejects.toMatchObject({ reason: 'refused' });
		expect(api.proveCredential).not.toHaveBeenCalled();
		expect(api.activateCredential).not.toHaveBeenCalled();
		expect(keystore.credentialTargetAbandon).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(api.cancelCredentialMigration).toHaveBeenCalledWith(ACCOUNT, MIGRATION);
		expect(keystore.credentialTargetCommit).not.toHaveBeenCalled();
	});

	it('resends a step with the same operation when its response is lost', async () => {
		api.startPasswordMigration.mockRejectedValueOnce(lost());
		api.stageCredential.mockRejectedValueOnce(lost());
		api.activateCredential.mockRejectedValueOnce(lost());
		await expect(change()).resolves.toEqual({ status: 'complete' });
		const [first, second] = api.startPasswordMigration.mock.calls;
		expect(second).toEqual(first);
		expect(api.stageCredential.mock.calls[1]).toEqual(api.stageCredential.mock.calls[0]);
		expect(api.activateCredential).toHaveBeenCalledTimes(2);
	});

	it('waits for a published head before it commits', async () => {
		api.activateCredential.mockResolvedValueOnce(inState('activating')).mockResolvedValueOnce(inState('activating')).mockResolvedValue(inState('active'));
		await expect(change()).resolves.toEqual({ status: 'complete' });
		expect(api.activateCredential).toHaveBeenCalledTimes(3);
		expect(keystore.credentialTargetCommit).toHaveBeenCalledTimes(1);
	});

	it('does not cancel when the activation result is unknown, and a reload settles it', async () => {
		api.activateCredential.mockRejectedValue(lost());
		await expect(change()).rejects.toMatchObject({ reason: 'unknown_outcome' });
		expect(api.cancelCredentialMigration).not.toHaveBeenCalled();
		expect(keystore.credentialTargetAbandon).not.toHaveBeenCalled();
		expect(JSON.parse(sessionStorage.getItem(JOURNAL)!)).toEqual({ migrationId: MIGRATION, kind: 'password_change' });

		api.getCredentialMigration.mockResolvedValue(inState('active'));
		await expect(resumeCredentialMigration(ACCOUNT)).resolves.toEqual({ kind: 'password_change', active: true });
		expect(keystore.credentialTargetCommit).toHaveBeenCalledWith({ accountId: ACCOUNT, migrationId: MIGRATION });
		await expect(resumeCredentialMigration(ACCOUNT)).resolves.toBeNull();
	});

	it('cancels an unfinished migration on resume', async () => {
		sessionStorage.setItem(JOURNAL, JSON.stringify({ migrationId: MIGRATION, kind: 'password_change' }));
		api.getCredentialMigration.mockResolvedValue(inState('proven'));
		await expect(resumeCredentialMigration(ACCOUNT)).resolves.toEqual({ kind: 'password_change', active: false });
		expect(api.cancelCredentialMigration).toHaveBeenCalledWith(ACCOUNT, MIGRATION);
		expect(keystore.credentialTargetCommit).not.toHaveBeenCalled();
	});

	it('drops the stored vault when this device cannot take the new credential', async () => {
		keystore.credentialTargetCommit.mockResolvedValue({ ok: false, code: 'no_pending_operation' });
		await expect(change()).resolves.toEqual({ status: 'complete' });
		expect(keystore.invalidatePersistedVault).toHaveBeenCalledWith({ accountId: ACCOUNT });
	});

	it('holds at the second factor of the target login', async () => {
		api.targetLoginComplete.mockResolvedValue({ twoFactor: { pendingToken: 'pending', expiresInSeconds: 300, methods: ['totp'] } });
		const outcome = await change();
		if (outcome.status !== 'twoFactorRequired') throw new Error('expected a second factor');
		expect(api.getStagedCredential).not.toHaveBeenCalled();
		await expect(completeCredentialMigration(outcome.pending, { ...proof, migrationId: 'another' })).rejects.toMatchObject({ reason: 'refused' });
		expect(api.activateCredential).not.toHaveBeenCalled();
		await completeCredentialMigration(outcome.pending, proof);
		expect(api.activateCredential).toHaveBeenCalledTimes(1);
		await abandonCredentialMigration(outcome.pending);
		expect(keystore.opaqueAbandonOperation).toHaveBeenCalledWith({ operationId: 'login' });
	});

	it('upgrades an SRP account without a head', async () => {
		await expect(migrateAtLogin({ accountId: ACCOUNT, password: 'pw' }, { kind: 'srp_to_opaque', grant: 'offer', ttlSeconds: 600 })).resolves.toEqual({ status: 'complete' });
		expect(keystore.credentialUpgradeStart).toHaveBeenCalledWith({ accountId: ACCOUNT, password: 'pw' });
		expect(heads.ensureCurrentHead).not.toHaveBeenCalled();
		expect(heads.successorState).not.toHaveBeenCalled();
	});
});

describe('recovery migrations', () => {
	const reset = () => resetByRecovery({ accountId: ACCOUNT, resetToken: 'reset-token', password: 'new' });

	it('enrols a kit and proves it with a fresh login by phrase', async () => {
		await enrollRecovery(ACCOUNT, 'kit-id', 'the words');
		expect(api.startRecoveryEnrolment).toHaveBeenCalledWith(ACCOUNT, expect.any(String), 'kit-id');
		expect(keystore.credentialEnrollStart).toHaveBeenCalledWith({ accountId: ACCOUNT, phrase: 'the words' });
		expect(keystore.opaqueStartAuth).toHaveBeenCalledWith({ phrase: 'the words' });
		expect(api.activateCredential).toHaveBeenCalledTimes(1);
	});

	it('resets without a session, from the state the reset grant opens', async () => {
		await reset();
		expect(heads.ensureCurrentHead).not.toHaveBeenCalled();
		expect(heads.successorState).not.toHaveBeenCalled();
		expect(api.getResetAccountState).toHaveBeenCalledWith(MIGRATION, 'grant');
		expect(keystore.credentialTargetStage).toHaveBeenCalledWith(
			expect.objectContaining({ successor: { scope: {}, secretBundles: ['recovered'] }, source: expect.objectContaining({ removedRecordHash: 'kit', removedWrapperHash: 'kit-slot', removedKitId: 'kit-id' }) })
		);
		expect(keystore.credentialTargetVerify).toHaveBeenCalledWith(expect.objectContaining({ secretBundles: ['recovered'] }));
		expect(sessionStorage.getItem(JOURNAL)).toBeNull();
	});

	it('leaves the head to the next sign-in when a key did not open', async () => {
		keystore.loadRecoveryKeys.mockResolvedValue({ ok: true, failed: [2], unverified: [] });
		await reset();
		expect(keystore.credentialTargetStage.mock.calls[0][0]).not.toHaveProperty('successor');
	});

	it('never cancels a reset through a session it does not have', async () => {
		keystore.credentialTargetVerify.mockResolvedValue({ ok: false, code: 'rejected', message: 'wrapper' });
		await expect(reset()).rejects.toMatchObject({ reason: 'refused' });
		expect(keystore.credentialTargetAbandon).toHaveBeenCalledWith({ accountId: ACCOUNT });
		expect(api.cancelCredentialMigration).not.toHaveBeenCalled();
	});
});
