import { sessionStepUpConfirm } from '$core/api/auth';
import { listPasskeys, passkeyStepUpInit, type PasskeyAssertion } from '$core/api/passkeys';
import { stepUpOpaqueConfirm } from '$core/api/twofactor';
import type { EnrollmentAction, RefreshResponse } from '$core/api/types';
import { isAuthOrigin } from '$core/products';
import { getAssertion, webauthnSupported } from './webauthn';

export async function passkeyStepUpOffered(accountId: string): Promise<boolean> {
	if (!isAuthOrigin || !webauthnSupported()) return false;
	return (await listPasskeys(accountId)).passkeys.length > 0;
}

async function assertPasskey(accountId: string): Promise<PasskeyAssertion> {
	const { challengeId, publicKey } = await passkeyStepUpInit(accountId);
	return { challengeId, credential: await getAssertion(publicKey) };
}

export async function passkeySessionStepUp(accountId: string): Promise<RefreshResponse> {
	return sessionStepUpConfirm({ passkey: await assertPasskey(accountId) }, accountId);
}

export async function passkeyEnrollmentStepUp(accountId: string, action: EnrollmentAction): Promise<string> {
	return (await stepUpOpaqueConfirm({ action, passkey: await assertPasskey(accountId) }, accountId)).grant;
}
