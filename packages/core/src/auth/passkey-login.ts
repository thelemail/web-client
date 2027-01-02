import { getMe } from '$core/api/auth';
import { passkeyLoginComplete, passkeyLoginInit, type PasskeyLoginGrant } from '$core/api/passkeys';
import { ApiCallError } from '$core/api/types';
import { adoptDpopKey, forgetDpopKey, pendingDpopSlot } from '$core/dpop/client';
import { parsePasskeyDescriptor, type PasskeyDescriptor } from '$core/keystore/credential/passkey';
import { keystore } from '$core/keystore/keystore-client';
import { base64UrlToBytes, bytesToBase64Url } from '$core/keystore/opaque-params';
import { b64decode, b64encode, bytesEqual } from '$core/keystore/productkeys/encoding';
import { auth } from '$core/stores/session.svelte';
import { expectOwnRp } from './passkey-enrolment';
import { knownPasskeys } from './known-passkeys';
import { PasskeyUnlockError } from './passkey-unlock-error';
import { discardSession, finishSignedIn, type PerformLoginOutcome } from './perform-login';
import { webauthnFailure } from './webauthn';
import { evaluatePrf, getPrfAssertion } from './webauthn-prf';

export interface PendingPasskeyLogin {
	grant: PasskeyLoginGrant;
	descriptor: PasskeyDescriptor;
	email: string;
	rememberMe: boolean;
}

export type PasskeyLoginOutcome = { status: 'complete'; slot: number } | { status: 'confirmRequired'; pending: PendingPasskeyLogin };

export interface PasskeyLoginInput {
	rememberMe: boolean;
	accountId?: string;
	anyPasskey?: boolean;
	signal?: AbortSignal;
}

function slotOf(outcome: PerformLoginOutcome): number {
	if (outcome.status !== 'complete') throw new PasskeyUnlockError();
	return outcome.result.slot;
}

async function openWith(pending: PendingPasskeyLogin, prfOutput: Uint8Array<ArrayBuffer>): Promise<PasskeyLoginOutcome> {
	const { grant, descriptor, email, rememberMe } = pending;
	const { accountId } = grant;
	const res = await keystore.passkeyUnlock({
		accountId,
		email,
		rpId: window.location.hostname,
		webauthnCredentialId: b64encode(descriptor.webauthnCredentialId),
		prfInput: b64encode(descriptor.prfInput),
		prfOutput,
		descriptor: grant.descriptor,
		wrapper: grant.wrapper,
		masterKeyId: grant.masterKeyId,
		encryptedPrivateKey: grant.encryptedPrivateKey
	});
	if (!res.ok) throw new PasskeyUnlockError();
	knownPasskeys.remember(accountId, { credentialId: bytesToBase64Url(descriptor.webauthnCredentialId), prfInput: descriptor.prfInput });
	const { accessToken, expiresInSeconds, tokenType, serverHalf } = grant;
	return { status: 'complete', slot: slotOf(await finishSignedIn({ accountId, accessToken, expiresInSeconds, tokenType, serverHalf, email, rememberMe })) };
}

function describe(grant: PasskeyLoginGrant, credentialId: string): PasskeyDescriptor {
	const descriptor = parsePasskeyDescriptor(b64decode(grant.descriptor));
	expectOwnRp(descriptor.rpId);
	if (descriptor.accountId !== grant.accountId || !bytesEqual(descriptor.webauthnCredentialId, base64UrlToBytes(credentialId))) throw new PasskeyUnlockError();
	return descriptor;
}

async function evaluate(pending: PendingPasskeyLogin): Promise<PasskeyLoginOutcome> {
	const { descriptor } = pending;
	const prfOutput = await evaluatePrf(descriptor.rpId, { credentialId: bytesToBase64Url(descriptor.webauthnCredentialId), prfInput: descriptor.prfInput });
	if (!prfOutput) throw new PasskeyUnlockError();
	return openWith(pending, prfOutput);
}

async function orDiscard<T>(accountId: string, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (err) {
		await discardSession(accountId);
		throw err;
	}
}

export async function signInWithPasskey({ rememberMe, accountId, anyPasskey = false, signal }: PasskeyLoginInput): Promise<PasskeyLoginOutcome> {
	const { challengeId, publicKey } = await passkeyLoginInit();
	signal?.throwIfAborted();
	const known = anyPasskey ? [] : knownPasskeys.evaluations(accountId);
	const { credential, prfOutput } = await getPrfAssertion(publicKey, known);
	const used = known.find((k) => k.credentialId === credential.id);
	const dpopSlot = pendingDpopSlot();
	let grant: PasskeyLoginGrant;
	try {
		signal?.throwIfAborted();
		grant = await passkeyLoginComplete({ challengeId, credential, enrollPersistentSession: rememberMe }, dpopSlot);
	} catch (err) {
		prfOutput?.fill(0);
		if (used && err instanceof ApiCallError && err.status === 401) knownPasskeys.drop(used.credentialId);
		await forgetDpopKey(dpopSlot);
		throw err;
	}
	await adoptDpopKey(dpopSlot, grant.accountId);
	auth.addSession(grant.accessToken, grant.expiresInSeconds, grant.accountId, grant.csrfToken, grant.tokenType);
	return orDiscard(grant.accountId, async () => {
		const descriptor = describe(grant, credential.id);
		const { email } = await getMe(grant.accountId);
		signal?.throwIfAborted();
		const pending = { grant, descriptor, email, rememberMe };
		if (prfOutput && used && bytesEqual(used.prfInput, descriptor.prfInput)) return openWith(pending, prfOutput);
		prfOutput?.fill(0);
		try {
			return await evaluate(pending);
		} catch (err) {
			if (webauthnFailure(err)) return { status: 'confirmRequired', pending };
			throw err;
		}
	});
}

export async function confirmPasskeyLogin(pending: PendingPasskeyLogin): Promise<PasskeyLoginOutcome> {
	try {
		return await evaluate(pending);
	} catch (err) {
		if (!webauthnFailure(err)) await discardSession(pending.grant.accountId);
		throw err;
	}
}

export function abandonPasskeyLogin(pending: PendingPasskeyLogin): Promise<void> {
	return discardSession(pending.grant.accountId);
}
