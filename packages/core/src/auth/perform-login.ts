import { cryptoPolicyMessage } from '$core/policy/messages';
import { loginInit, loginComplete, logout } from '$core/api/auth';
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
	type TwoFactorMethod,
	type TwoFactorVerifyResponse
} from '$core/api/types';
import { adoptDpopKey, forgetDpopKey, pendingDpopSlot } from '$core/dpop/client';
import { isRestartableLoginProofError, solveProof } from '$core/auth/proof-of-work';
import {
	abandonCredentialMigration,
	completeCredentialMigration,
	migrateAtLogin,
	type PendingCredentialMigration
} from '$core/auth/credential-migration';
import { getAssertion } from '$core/auth/webauthn';
import { keystore } from '$core/keystore/keystore-client';
import { auth } from '$core/stores/session.svelte';
import { accounts } from '$core/stores/accounts.svelte';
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

interface SignedIn {
	accountId: string;
	accessToken: string;
	expiresInSeconds: number;
	tokenType?: TokenType;
	serverHalf?: string;
	email: string;
	rememberMe: boolean;
}

interface PendingUpgrade {
	migration: PendingCredentialMigration;
	signedIn: SignedIn;
	required: boolean;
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
	upgrade?: PendingUpgrade;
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

type LoginProofSolver = (init: LoginInitResponse) => Promise<string | undefined>;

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
		const init = await loginInit({ email, ke1: start.ke1, credentialMigrations: true });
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
				proof,
				credentialMigrations: true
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
					password,
					dpopSlot
				}
			};
		}

		return await finishOpaqueLogin(complete, start.operationId, email, rememberMe, password, dpopSlot);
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
	const init = await loginInit({ email, credentialMigrations: true });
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
				proof,
				credentialMigrations: true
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
	password: string,
	dpopSlot: string | undefined
): Promise<PerformLoginOutcome> {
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
		serverAuthScheme: 'opaque_v1'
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
	return upgradeCredential(grant, signedInAs(grant, email, rememberMe), password, false);
}

function signedInAs(grant: Partial<LoginSessionGrant>, email: string, rememberMe: boolean): SignedIn {
	return {
		accountId: grant.accountId as string,
		accessToken: grant.accessToken as string,
		expiresInSeconds: grant.expiresInSeconds as number,
		tokenType: grant.tokenType,
		serverHalf: grant.serverHalf,
		email,
		rememberMe
	};
}

async function upgradeCredential(
	grant: Partial<LoginSessionGrant>,
	signedIn: SignedIn,
	password: string,
	required: boolean
): Promise<PerformLoginOutcome> {
	if (!grant.credentialMigration) {
		if (!required) return finishSignedIn(signedIn);
		await discardSession(signedIn.accountId);
		console.error('login: the server offered no upgrade for a password-only credential');
		throw new Error(m.auth_login_unlock_failed());
	}
	try {
		const outcome = await migrateAtLogin({ accountId: signedIn.accountId, password }, grant.credentialMigration);
		if (outcome.status === 'twoFactorRequired') {
			const { twoFactor } = outcome.pending;
			return {
				status: 'twoFactorRequired',
				pending: {
					pendingToken: twoFactor.pendingToken,
					methods: twoFactor.methods,
					email: signedIn.email,
					rememberMe: signedIn.rememberMe,
					expiresAt: Date.now() + twoFactor.expiresInSeconds * 1000,
					upgrade: { migration: outcome.pending, signedIn, required }
				}
			};
		}
	} catch (err) {
		await upgradeFailed(err, signedIn, required);
	}
	return finishSignedIn(signedIn);
}

async function upgradeFailed(err: unknown, signedIn: SignedIn, required: boolean): Promise<void> {
	if (!required) {
		console.warn('login: the credential was not upgraded', err);
		return;
	}
	await discardSession(signedIn.accountId);
	if (cryptoPolicyMessage(err)) throw err;
	console.error('login: credential upgrade failed', err);
	throw new Error(m.auth_login_unlock_failed());
}

export async function discardSession(accountId: string): Promise<void> {
	await keystore.lock({ accountId });
	try {
		await logout(accountId);
	} catch (err) {
		console.warn('login: the session was not retired', err);
	}
	auth.forgetSession(accountId);
}

export async function finishSignedIn(s: SignedIn): Promise<PerformLoginOutcome> {
	if (s.rememberMe && s.serverHalf) {
		try {
			await keystore.enrollPersistent({ accountId: s.accountId, serverHalf: s.serverHalf });
		} catch (err) {
			console.warn('login: remember-me enrollment failed (non-fatal)', err);
		}
	}
	if (s.rememberMe && platform.session) {
		try {
			await platform.session.persist(s.accountId);
		} catch (err) {
			console.warn('login: could not persist the native session (non-fatal)', err);
		}
	}
	const result = await finishLoginSession(s.accountId, s.accessToken, s.expiresInSeconds, s.email, s.tokenType);
	return { status: 'complete', result };
}

function unlockFailure(code: string): Error {
	console.error('login: completeLoginUnlock failed', code);
	return new Error(code === 'invalid_credentials' ? m.auth_login_unlock_failed() : m.auth_login_interrupted());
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

	return upgradeCredential(grant, signedInAs(grant, email, rememberMe), password, isAuthOrigin);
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

async function finishVerified(res: TwoFactorVerifyResponse | undefined, pending: PendingTwoFactorLogin): Promise<PerformLoginOutcome> {
	const upgrade = pending.upgrade;
	if (!upgrade) return finishPendingLogin(await assertSessionGrant(res, pending), pending);
	try {
		await completeCredentialMigration(upgrade.migration, res?.targetProof);
	} catch (err) {
		await upgradeFailed(err, upgrade.signedIn, upgrade.required);
	}
	return finishSignedIn(upgrade.signedIn);
}

export function upgradeSkippable(pending: PendingTwoFactorLogin): boolean {
	return pending.upgrade?.required === false;
}

export async function skipCredentialUpgrade(pending: PendingTwoFactorLogin): Promise<PerformLoginOutcome> {
	const { migration, signedIn } = pending.upgrade as PendingUpgrade;
	await abandonCredentialMigration(migration);
	return finishSignedIn(signedIn);
}

async function finishPendingLogin(
	grant: Partial<LoginSessionGrant>,
	pending: PendingTwoFactorLogin
): Promise<PerformLoginOutcome> {
	if (pending.opaqueOperationId) {
		try {
			return await finishOpaqueLogin(
				grant,
				pending.opaqueOperationId,
				pending.email,
				pending.rememberMe,
				pending.password ?? '',
				pending.dpopSlot
			);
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
	return finishVerified(res, pending);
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
	return finishVerified(res, pending);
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
	return finishVerified(res, pending);
}

export async function abandonTwoFactorLogin(pending: PendingTwoFactorLogin): Promise<void> {
	if (pending.upgrade) {
		await abandonCredentialMigration(pending.upgrade.migration);
		await discardSession(pending.upgrade.signedIn.accountId);
		return;
	}
	if (pending.dpopSlot) await forgetDpopKey(pending.dpopSlot);
	if (pending.opaqueOperationId) {
		await abandonOpaqueOperation(pending.opaqueOperationId);
		return;
	}
	await abandonSrpLogin();
}
