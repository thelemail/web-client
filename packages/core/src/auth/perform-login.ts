import { cryptoPolicyMessage } from '$core/policy/messages';
import {
	getMe,
	getMigrationStatus,
	loginInit,
	loginComplete,
	logout,
	migrationFinalize,
	migrationRegistrationInit,
	migrationStage
} from '$core/api/auth';
import {
	init2faWebauthn,
	verify2faBackupCode,
	verify2faTotp,
	verify2faWebauthn
} from '$core/api/twofactor';
import {
	ApiCallError,
	type LoginInitResponse,
	type LoginSessionGrant,
	type TokenType,
	type TwoFactorMethod
} from '$core/api/types';
import { adoptDpopKey, forgetDpopKey, pendingDpopSlot } from '$core/dpop/client';
import { isRestartableLoginProofError, solveProof } from '$core/auth/proof-of-work';
import { getAssertion } from '$core/auth/webauthn';
import { csrfStore } from '$core/api/client';
import { keystore } from '$core/keystore/keystore-client';
import { auth } from '$core/stores/session.svelte';
import { accounts } from '$core/stores/accounts.svelte';
import { bytesToHex } from '$core/keys/encode';
import { isAuthOrigin } from '$core/products';
import { pendingProductSlots } from '$core/producthandoff/pending';
import { platform } from '$platform';
import { m } from '$paraglide/messages.js';

export interface PerformLoginInput {
	email: string;
	password: string;
	rememberMe?: boolean;
	signal?: AbortSignal;
	onVerifying?: (active: boolean) => void;
}

export interface PerformLoginResult {
	accountId: string;
	slot: number;
}

export interface PendingTwoFactorLogin {
	pendingToken: string;
	methods: TwoFactorMethod[];
	email: string;
	rememberMe: boolean;
	expiresAt: number;
	srpSalt?: string;
	opaqueOperationId?: string;
	password?: string;
	dpopSlot?: string;
}

export type PerformLoginOutcome =
	| { status: 'complete'; result: PerformLoginResult }
	| { status: 'twoFactorRequired'; pending: PendingTwoFactorLogin };

export class TwoFactorRejectedError extends Error {
	constructor() {
		super('two-factor code rejected');
		this.name = 'TwoFactorRejectedError';
	}
}

export class TwoFactorExpiredError extends Error {
	constructor() {
		super('two-factor challenge expired');
		this.name = 'TwoFactorExpiredError';
	}
}

const FINALIZE_ATTEMPTS = 3;
const FINALIZE_RETRY_MS = 400;

async function finalizeMigration(finalizeToken: string): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await migrationFinalize({ finalizeToken });
			return;
		} catch (err) {
			const refused = err instanceof ApiCallError && err.status >= 400 && err.status < 500;
			if (refused || attempt === FINALIZE_ATTEMPTS) throw err;
			await new Promise((resolve) => setTimeout(resolve, FINALIZE_RETRY_MS * attempt));
		}
	}
}

async function serverFinalized(accountId: string, masterKeyId: string): Promise<boolean> {
	try {
		const status = await getMigrationStatus(accountId);
		return status.authScheme === 'opaque_v1' && !status.migrationState && status.masterKeyId === masterKeyId;
	} catch (err) {
		console.warn('login: migration status unavailable', err);
		return false;
	}
}

async function unlockedKeyIsPublished(accountId: string): Promise<boolean> {
	try {
		const [me, local] = await Promise.all([getMe(accountId), keystore.getPublicKey({ accountId })]);
		return local.ok && bytesToHex(local.fingerprint) === me.keyFingerprint.toLowerCase();
	} catch (err) {
		console.warn('login: published key unavailable', err);
		return false;
	}
}

async function finalizeStagedMigration(
	accountId: string,
	finalizeToken: string,
	masterKeyId: string
): Promise<void> {
	if (!(await unlockedKeyIsPublished(accountId))) {
		await keystore.lock({ accountId });
		auth.forgetSession(accountId);
		console.error('login: staged key does not match the published key');
		throw new Error(m.auth_login_unlock_failed());
	}
	let finalized = true;
	try {
		await finalizeMigration(finalizeToken);
	} catch (err) {
		console.warn('login: migration finalize failed', err);
		finalized = await serverFinalized(accountId, masterKeyId);
	}
	if (!finalized) return;
	try {
		const promoted = await keystore.migrationFinalized({ accountId });
		if (!promoted.ok) console.warn('login: vault promotion failed', promoted.code);
	} catch (err) {
		console.warn('login: vault promotion failed', err);
	}
}

async function stageMigration(grantToken: string, accountId: string, password: string): Promise<boolean> {
	const start = await keystore.migrationStartRegistration({ accountId, password });
	if (!start.ok) return false;
	const init = await migrationRegistrationInit({
		grantToken,
		registrationRequest: start.registrationRequest
	});
	const finish = await keystore.migrationFinishStage({
		accountId,
		operationId: start.operationId,
		registrationResponse: init.registrationResponse
	});
	if (!finish.ok) return false;
	await migrationStage({
		grantToken,
		opaqueRecord: finish.opaqueRecord,
		wrappedMasterKey: finish.wrappedMasterKey,
		masterKeyId: finish.masterKeyId,
		opaqueParamsVersion: finish.opaqueParamsVersion,
		stagedEncryptedPrivateKey: finish.stagedEncryptedPrivateKey
	});
	return true;
}

async function stageMigrationIfGranted(
	grant: Partial<LoginSessionGrant>,
	accountId: string,
	password: string
): Promise<void> {
	if (!grant.migrationStageGrant) return;
	try {
		await stageMigration(grant.migrationStageGrant, accountId, password);
	} catch (err) {
		console.warn('login: migration stage failed (non-fatal)', err);
	}
}

type LoginProofSolver = (init: LoginInitResponse) => Promise<string | undefined>;

const solveQuietly: LoginProofSolver = async (init) =>
	init.proofChallenge ? solveProof(init.proofChallenge, new AbortController().signal) : undefined;

function loginProofSolver(input: PerformLoginInput): LoginProofSolver {
	return async (init) => {
		if (!init.proofChallenge) return undefined;
		input.onVerifying?.(true);
		try {
			return await solveProof(init.proofChallenge, input.signal ?? new AbortController().signal);
		} finally {
			input.onVerifying?.(false);
		}
	};
}

async function tryOpaqueLogin(
	email: string,
	password: string,
	rememberMe: boolean,
	proofFor: LoginProofSolver,
	signal: AbortSignal | undefined
): Promise<PerformLoginOutcome | null> {
	signal?.throwIfAborted();
	const start = await keystore.opaqueStartAuth({ password, email });
	const dpopSlot = pendingDpopSlot();
	try {
		signal?.throwIfAborted();
		const init = await loginInit({ email, ke1: start.ke1 });
		if (!init.accountId || !init.ke2) {
			await keystore.opaqueAbandonOperation({ operationId: start.operationId });
			return null;
		}
		const proof = await proofFor(init);
		signal?.throwIfAborted();
		const finish = await keystore.opaqueFinishAuth({
			operationId: start.operationId,
			accountId: init.accountId,
			ke2: init.ke2
		});
		if (!finish.ok) {
			return null;
		}

		signal?.throwIfAborted();
		const complete = await loginComplete(
			{
				challengeId: init.challengeId,
				ke3: finish.ke3,
				enrollPersistentSession: rememberMe,
				proof
			},
			dpopSlot
		);
		signal?.throwIfAborted();

		if (complete.twoFactor) {
			return {
				status: 'twoFactorRequired',
				pending: {
					pendingToken: complete.twoFactor.pendingToken,
					methods: complete.twoFactor.methods,
					email,
					rememberMe,
					expiresAt: Date.now() + complete.twoFactor.expiresInSeconds * 1000,
					opaqueOperationId: start.operationId,
					dpopSlot
				}
			};
		}

		const result = await finishOpaqueLogin(complete, start.operationId, email, rememberMe, dpopSlot);
		return { status: 'complete', result };
	} catch (err) {
		await abandonOpaqueOperation(start.operationId);
		await forgetDpopKey(dpopSlot);
		throw err;
	}
}

async function abandonSrpLogin(): Promise<void> {
	try {
		await keystore.abandonLogin();
	} catch (err) {
		console.warn('login: abandon failed (non-fatal)', err);
	}
}

async function abandonOpaqueOperation(operationId: string): Promise<void> {
	try {
		await keystore.opaqueAbandonOperation({ operationId });
	} catch (err) {
		console.warn('login: abandon failed (non-fatal)', err);
	}
}

export async function performLogin(input: PerformLoginInput): Promise<PerformLoginOutcome> {
	const outcome = await attemptLoginOnce(input);
	if (outcome.status === 'twoFactorRequired' && input.signal?.aborted) {
		await abandonTwoFactorLogin(outcome.pending);
		input.signal.throwIfAborted();
	}
	return outcome;
}

async function attemptLoginOnce(input: PerformLoginInput): Promise<PerformLoginOutcome> {
	try {
		return await attemptLogin(input);
	} catch (err) {
		if (!isRestartableLoginProofError(err)) throw err;
		return attemptLogin(input);
	}
}

async function attemptLogin(input: PerformLoginInput): Promise<PerformLoginOutcome> {
	const { email, rememberMe = false } = input;
	let password = input.password;
	const proofFor = loginProofSolver(input);

	const opaqueOutcome = await tryOpaqueLogin(email, password, rememberMe, proofFor, input.signal);
	if (opaqueOutcome) {
		password = '';
		return opaqueOutcome;
	}

	input.signal?.throwIfAborted();
	const init = await loginInit({ email });
	const proof = await proofFor(init);
	input.signal?.throwIfAborted();
	const proofs = await keystore.prepareLogin({
		email,
		password,
		modulus: init.modulus as string,
		salt: init.salt as string,
		serverPublicEphemeral: init.serverPublicEphemeral as string
	});

	const dpopSlot = pendingDpopSlot();
	let complete: Awaited<ReturnType<typeof loginComplete>>;
	try {
		input.signal?.throwIfAborted();
		complete = await loginComplete(
			{
				challengeId: init.challengeId,
				clientPublicEphemeral: proofs.clientPublicEphemeral,
				clientProof: proofs.clientProof,
				enrollPersistentSession: rememberMe,
				proof
			},
			dpopSlot
		);
		input.signal?.throwIfAborted();
	} catch (err) {
		await abandonSrpLogin();
		await forgetDpopKey(dpopSlot);
		throw err;
	}

	const verified = await keystore.verifyLoginProof({ serverProof: complete.serverProof as string });
	if (!verified.ok) {
		password = '';
		await abandonSrpLogin();
		await forgetDpopKey(dpopSlot);
		console.error('login: server proof verification failed', verified.code);
		throw new Error(
			verified.code === 'no_pending_login'
				? m.auth_login_interrupted()
				: m.auth_login_server_unverified()
		);
	}

	if (complete.twoFactor) {
		const pendingPassword = password;
		password = '';
		return {
			status: 'twoFactorRequired',
			pending: {
				pendingToken: complete.twoFactor.pendingToken,
				methods: complete.twoFactor.methods,
				email,
				rememberMe,
				expiresAt: Date.now() + complete.twoFactor.expiresInSeconds * 1000,
				srpSalt: init.salt,
				password: pendingPassword,
				dpopSlot
			}
		};
	}

	try {
		return await finishLogin(complete, email, init.salt as string, rememberMe, password, dpopSlot);
	} finally {
		password = '';
	}
}

async function finishOpaqueLogin(
	grant: Partial<LoginSessionGrant>,
	operationId: string,
	email: string,
	rememberMe: boolean,
	dpopSlot: string | undefined
): Promise<PerformLoginResult> {
	if (
		!grant.accountId ||
		!grant.accessToken ||
		!grant.expiresInSeconds ||
		!grant.encryptedPrivateKey ||
		!grant.wrappedMasterKey ||
		!grant.masterKeyId
	) {
		if (dpopSlot) await forgetDpopKey(dpopSlot);
		throw new Error(m.auth_login_unexpected_response());
	}
	if (dpopSlot) await adoptDpopKey(dpopSlot, grant.accountId);
	auth.addSession(grant.accessToken, grant.expiresInSeconds, grant.accountId, grant.csrfToken, grant.tokenType);
	const unlock = await keystore.opaqueCompleteLoginUnlock({
		operationId,
		accountId: grant.accountId,
		encryptedPrivateKey: grant.encryptedPrivateKey,
		wrappedMasterKey: grant.wrappedMasterKey,
		masterKeyId: grant.masterKeyId,
		opaqueParamsVersion: grant.opaqueParamsVersion ?? 1,
		serverAuthScheme: grant.staged ? 'srp_v1' : 'opaque_v1'
	});
	if (!unlock.ok) {
		auth.forgetSession(grant.accountId);
		console.error('login: opaqueCompleteLoginUnlock failed', unlock.code);
		throw new Error(
			unlock.code === 'no_pending_operation'
				? m.auth_login_interrupted()
				: m.auth_login_unlock_failed()
		);
	}
	if (grant.staged && grant.migrationFinalizeGrant) {
		await finalizeStagedMigration(grant.accountId, grant.migrationFinalizeGrant, grant.masterKeyId);
	}

	if (rememberMe && grant.serverHalf) {
		try {
			await keystore.enrollPersistent({ accountId: grant.accountId, serverHalf: grant.serverHalf });
		} catch (err) {
			console.warn('login: remember-me enrollment failed (non-fatal)', err);
		}
	}
	if (rememberMe && platform.session) {
		try {
			await platform.session.persist(grant.accountId);
		} catch (err) {
			console.warn('login: could not persist the native session (non-fatal)', err);
		}
	}

	return finishLoginSession(grant.accountId, grant.accessToken, grant.expiresInSeconds, email, grant.tokenType);
}

function unlockFailure(code: string): Error {
	console.error('login: completeLoginUnlock failed', code);
	return new Error(code === 'invalid_credentials' ? m.auth_login_unlock_failed() : m.auth_login_interrupted());
}

async function retireSrpSession(grant: Partial<LoginSessionGrant>, accountId: string): Promise<void> {
	csrfStore.remember(accountId, grant.csrfToken);
	try {
		await logout(accountId);
	} catch (err) {
		console.warn('login: the SRP session was not retired', err);
	} finally {
		csrfStore.forget(accountId);
	}
}

async function upgradeAtAuth(
	grant: Partial<LoginSessionGrant>,
	accountId: string,
	email: string,
	srpSalt: string,
	rememberMe: boolean,
	password: string
): Promise<PerformLoginOutcome> {
	const unlock = await keystore.completeLoginUnlock({
		accountId,
		encryptedPrivateKey: grant.encryptedPrivateKey as string,
		keySalt: grant.keySalt as string,
		srpSalt
	});
	if (!unlock.ok) throw unlockFailure(unlock.code);
	let staged = false;
	try {
		if (grant.migrationStageGrant) staged = await stageMigration(grant.migrationStageGrant, accountId, password);
	} catch (err) {
		if (cryptoPolicyMessage(err)) throw err;
		console.error('login: migration stage failed', err);
	} finally {
		await keystore.lock({ accountId });
	}
	if (!staged) throw new Error(m.auth_login_unlock_failed());
	await retireSrpSession(grant, accountId);
	const outcome = await tryOpaqueLogin(email, password, rememberMe, solveQuietly, undefined);
	if (!outcome) {
		console.error('login: the staged credential did not sign in');
		throw new Error(m.auth_login_unlock_failed());
	}
	return outcome;
}

async function finishLogin(
	grant: Partial<LoginSessionGrant>,
	email: string,
	srpSalt: string,
	rememberMe: boolean,
	password: string,
	dpopSlot: string | undefined
): Promise<PerformLoginOutcome> {
	if (
		!grant.accountId ||
		!grant.accessToken ||
		!grant.expiresInSeconds ||
		!grant.encryptedPrivateKey ||
		!grant.keySalt
	) {
		if (dpopSlot) await forgetDpopKey(dpopSlot);
		throw new Error(m.auth_login_unexpected_response());
	}
	if (dpopSlot) await adoptDpopKey(dpopSlot, grant.accountId);
	if (isAuthOrigin) return upgradeAtAuth(grant, grant.accountId, email, srpSalt, rememberMe, password);
	auth.addSession(grant.accessToken, grant.expiresInSeconds, grant.accountId, grant.csrfToken, grant.tokenType);
	const unlock = await keystore.completeLoginUnlock({
		accountId: grant.accountId,
		encryptedPrivateKey: grant.encryptedPrivateKey,
		keySalt: grant.keySalt,
		srpSalt
	});
	if (!unlock.ok) {
		auth.forgetSession(grant.accountId);
		throw unlockFailure(unlock.code);
	}

	if (rememberMe && grant.serverHalf) {
		try {
			await keystore.enrollPersistent({ accountId: grant.accountId, serverHalf: grant.serverHalf });
		} catch (err) {
			console.warn('login: remember-me enrollment failed (non-fatal)', err);
		}
	}

	void stageMigrationIfGranted(grant, grant.accountId, password);
	const result = await finishLoginSession(grant.accountId, grant.accessToken, grant.expiresInSeconds, email, grant.tokenType);
	return { status: 'complete', result };
}

async function finishLoginSession(
	accountId: string,
	accessToken: string,
	expiresInSeconds: number,
	email: string,
	tokenType: TokenType | undefined
): Promise<PerformLoginResult> {
	auth.setSession(accessToken, expiresInSeconds, accountId, tokenType);
	await auth.loadProfile();
	await accounts.load();
	email = auth.email ?? email;
	const existing = accounts.byId(accountId);
	const now = Date.now();
	let slot: number;
	if (existing) {
		slot = existing.slot;
		await accounts.upsert({ ...existing, email, lastActiveAt: now });
	} else {
		const product = isAuthOrigin ? pendingProductSlots() : null;
		slot = accounts.allocateSlot(product?.get(accountId), product?.values());
		await accounts.upsert({ accountId, slot, email, addedAt: now, lastActiveAt: now });
	}
	auth.vaultOpened(accountId);
	return { accountId, slot };
}

async function classifyTwoFactorError(err: unknown, pending: PendingTwoFactorLogin): Promise<never> {
	if (err instanceof ApiCallError) {
		if (err.status === 401) {
			throw new TwoFactorRejectedError();
		}
		if (err.status === 404 || err.status === 410) {
			if (pending.dpopSlot) await forgetDpopKey(pending.dpopSlot);
			throw new TwoFactorExpiredError();
		}
	}
	throw err;
}

async function assertSessionGrant(res: unknown, pending: PendingTwoFactorLogin): Promise<Partial<LoginSessionGrant>> {
	const grant = res as Partial<LoginSessionGrant>;
	if (!grant.accessToken || !grant.accountId || !grant.encryptedPrivateKey) {
		if (pending.dpopSlot) await forgetDpopKey(pending.dpopSlot);
		throw new Error(m.auth_login_unexpected_response());
	}
	return grant;
}

async function finishPendingLogin(
	grant: Partial<LoginSessionGrant>,
	pending: PendingTwoFactorLogin
): Promise<PerformLoginOutcome> {
	if (pending.opaqueOperationId) {
		try {
			const result = await finishOpaqueLogin(
				grant,
				pending.opaqueOperationId,
				pending.email,
				pending.rememberMe,
				pending.dpopSlot
			);
			return { status: 'complete', result };
		} catch (err) {
			await abandonOpaqueOperation(pending.opaqueOperationId);
			throw err;
		}
	}
	return finishLogin(
		grant,
		pending.email,
		pending.srpSalt as string,
		pending.rememberMe,
		pending.password ?? '',
		pending.dpopSlot
	);
}

export async function submitTwoFactorTotp(
	pending: PendingTwoFactorLogin,
	code: string
): Promise<PerformLoginOutcome> {
	let res;
	try {
		res = await verify2faTotp(
			{
				pendingToken: pending.pendingToken,
				code,
				enrollPersistentSession: pending.rememberMe
			},
			pending.dpopSlot
		);
	} catch (err) {
		await classifyTwoFactorError(err, pending);
	}
	return finishPendingLogin(await assertSessionGrant(res, pending), pending);
}

export async function submitTwoFactorBackupCode(
	pending: PendingTwoFactorLogin,
	code: string
): Promise<PerformLoginOutcome> {
	let res;
	try {
		res = await verify2faBackupCode(
			{
				pendingToken: pending.pendingToken,
				code,
				enrollPersistentSession: pending.rememberMe
			},
			pending.dpopSlot
		);
	} catch (err) {
		await classifyTwoFactorError(err, pending);
	}
	return finishPendingLogin(await assertSessionGrant(res, pending), pending);
}

export async function submitTwoFactorWebauthn(
	pending: PendingTwoFactorLogin
): Promise<PerformLoginOutcome> {
	let options;
	try {
		options = await init2faWebauthn({ pendingToken: pending.pendingToken });
	} catch (err) {
		await classifyTwoFactorError(err, pending);
	}
	const credential = await getAssertion(options);
	let res;
	try {
		res = await verify2faWebauthn(
			{
				pendingToken: pending.pendingToken,
				credential,
				enrollPersistentSession: pending.rememberMe
			},
			pending.dpopSlot
		);
	} catch (err) {
		await classifyTwoFactorError(err, pending);
	}
	return finishPendingLogin(await assertSessionGrant(res, pending), pending);
}

export async function abandonTwoFactorLogin(pending: PendingTwoFactorLogin): Promise<void> {
	if (pending.dpopSlot) await forgetDpopKey(pending.dpopSlot);
	if (pending.opaqueOperationId) {
		await abandonOpaqueOperation(pending.opaqueOperationId);
		return;
	}
	await abandonSrpLogin();
}
