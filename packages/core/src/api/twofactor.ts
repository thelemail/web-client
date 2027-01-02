import { apiFetch } from './client';
import type { PasskeyAssertion } from './passkeys';
import type {
	EnrollmentAction,
	RefreshResponse,
	TwoFactorProof,
	TwoFactorStatus,
	TwoFactorVerifyResponse,
	TwoFactorWebauthnCredential
} from './types';

const P = {
	totpVerify: '/v1/auth/2fa/totp/verify',
	webauthnInit: '/v1/auth/2fa/webauthn/init',
	webauthnVerify: '/v1/auth/2fa/webauthn/verify',
	backupCodeVerify: '/v1/auth/2fa/backup-code/verify',
	status: '/v1/2fa',
	stepUpInit: '/v1/2fa/step-up/opaque/init',
	stepUpConfirm: '/v1/2fa/step-up/opaque/confirm',
	totpEnrollInit: '/v1/2fa/totp/init',
	totpActivate: '/v1/2fa/totp/activate',
	totpDisable: '/v1/2fa/totp/disable',
	webauthnEnrollInit: '/v1/2fa/webauthn/init',
	webauthnActivate: '/v1/2fa/webauthn/activate',
	webauthnDelete: (id: string) => `/v1/2fa/webauthn/credentials/${id}/delete`,
	webauthnRename: (id: string) => `/v1/2fa/webauthn/credentials/${id}/rename`,
	webauthnProofInit: '/v1/2fa/proof/webauthn/init',
	backupCodesRegenerate: '/v1/2fa/backup-codes/regenerate'
} as const;

export function verify2faTotp(
	req: { pendingToken: string; code: string; enrollPersistentSession?: boolean },
	dpopSlot?: string
) {
	return apiFetch<TwoFactorVerifyResponse>(P.totpVerify, {
		method: 'POST',
		body: req,
		skipAuth: true,
		headers: { 'X-Client': 'web' },
		dpopSlot
	});
}

export function init2faWebauthn(req: { pendingToken: string }) {
	return apiFetch<{ publicKey: unknown }>(P.webauthnInit, {
		method: 'POST',
		body: req,
		skipAuth: true
	});
}

export function verify2faWebauthn(
	req: { pendingToken: string; credential: unknown; enrollPersistentSession?: boolean },
	dpopSlot?: string
) {
	return apiFetch<TwoFactorVerifyResponse>(P.webauthnVerify, {
		method: 'POST',
		body: req,
		skipAuth: true,
		headers: { 'X-Client': 'web' },
		dpopSlot
	});
}

export function verify2faBackupCode(
	req: { pendingToken: string; code: string; enrollPersistentSession?: boolean },
	dpopSlot?: string
) {
	return apiFetch<TwoFactorVerifyResponse>(P.backupCodeVerify, {
		method: 'POST',
		body: req,
		skipAuth: true,
		headers: { 'X-Client': 'web' },
		dpopSlot
	});
}

export function getTwoFactorStatus(accountId?: string) {
	return apiFetch<TwoFactorStatus>(P.status, { method: 'GET', accountId });
}

export function stepUpOpaqueInit(
	req: { ke1: string; action: EnrollmentAction },
	accountId?: string
) {
	return apiFetch<{ challengeId: string; ke2: string; challengeTtlSeconds: number }>(
		P.stepUpInit,
		{ method: 'POST', body: req, accountId }
	);
}

export function stepUpOpaqueConfirm(
	req: { action: EnrollmentAction } & ({ challengeId: string; ke3: string; proof?: TwoFactorProof } | { passkey: PasskeyAssertion }),
	accountId?: string
) {
	return apiFetch<{ grant: string; grantExpiresInSeconds: number }>(P.stepUpConfirm, {
		method: 'POST',
		body: req,
		accountId,
		skipRetryOnUnauthorized: true
	});
}

export function totpEnrollInit(grant: string, accountId?: string) {
	return apiFetch<{ otpauthUrl: string; qrPngBase64: string }>(P.totpEnrollInit, {
		method: 'POST',
		body: { grant },
		accountId
	});
}

export function totpActivate(req: { code: string; grant: string }, accountId?: string) {
	return apiFetch<{ session: RefreshResponse; backupCodes?: string[] }>(P.totpActivate, {
		method: 'POST',
		body: req,
		accountId
	});
}

export function totpDisable(accountId?: string) {
	return apiFetch<{ session: RefreshResponse }>(P.totpDisable, { method: 'POST', accountId });
}

export function webauthnEnrollInit(grant: string, accountId?: string) {
	return apiFetch<{ registrationId: string; publicKey: unknown }>(P.webauthnEnrollInit, {
		method: 'POST',
		body: { grant },
		accountId
	});
}

export function webauthnActivate(
	req: { registrationId: string; credential: unknown; name: string; grant: string },
	accountId?: string
) {
	return apiFetch<{
		credential: TwoFactorWebauthnCredential;
		session: RefreshResponse;
		backupCodes?: string[];
	}>(P.webauthnActivate, { method: 'POST', body: req, accountId });
}

export function webauthnRename(id: string, name: string, accountId?: string) {
	return apiFetch<TwoFactorWebauthnCredential>(P.webauthnRename(id), {
		method: 'POST',
		body: { name },
		accountId
	});
}

export function webauthnDelete(id: string, accountId?: string) {
	return apiFetch<{ session: RefreshResponse }>(P.webauthnDelete(id), { method: 'POST', accountId });
}

export function webauthnProofInit(accountId?: string) {
	return apiFetch<{ registrationId: string; publicKey: unknown }>(P.webauthnProofInit, {
		method: 'POST',
		accountId
	});
}

export function regenerateBackupCodes(accountId?: string) {
	return apiFetch<{ session: RefreshResponse; backupCodes?: string[] }>(P.backupCodesRegenerate, {
		method: 'POST',
		accountId
	});
}
