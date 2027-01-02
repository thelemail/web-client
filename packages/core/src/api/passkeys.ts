import type { AssertionCredential } from '$core/auth/webauthn';
import { apiFetch } from './client';
import type { TokenType } from './types';

export interface PasskeyInfo {
	passkeyId: string;
	name: string;
	synced: boolean;
	paused?: boolean;
	createdAt: string;
	lastUsedAt?: string;
}

export interface PasskeyList {
	available: boolean;
	passkeys: PasskeyInfo[];
}

export interface PasskeyChallenge {
	challengeId: string;
	publicKey: unknown;
	challengeTtlSeconds: number;
}

export interface PasskeyAssertion {
	challengeId: string;
	credential: AssertionCredential;
}

export interface PasskeyLoginGrant {
	csrfToken?: string;
	accountId: string;
	accessToken: string;
	tokenType: TokenType;
	expiresInSeconds: number;
	encryptedPrivateKey: string;
	masterKeyId: string;
	descriptor: string;
	wrapper: string;
	serverHalf?: string;
}

export function listPasskeys(accountId: string) {
	return apiFetch<PasskeyList>('/v1/auth/passkeys', { method: 'GET', accountId });
}

export function removePausedPasskey(accountId: string, passkeyId: string) {
	return apiFetch<void>(`/v1/auth/passkeys/${encodeURIComponent(passkeyId)}`, { method: 'DELETE', accountId });
}

export function getPasskeyStatus() {
	return apiFetch<{ available: boolean }>('/v1/auth/passkey/status', { method: 'GET', skipAuth: true });
}

export function passkeyLoginInit() {
	return apiFetch<PasskeyChallenge>('/v1/auth/passkey/init', { method: 'POST', skipAuth: true });
}

export function passkeyLoginComplete(req: PasskeyAssertion & { enrollPersistentSession: boolean }, dpopSlot: string) {
	return apiFetch<PasskeyLoginGrant>('/v1/auth/passkey/complete', {
		method: 'POST',
		body: req,
		skipAuth: true,
		headers: { 'X-Client': 'web' },
		dpopSlot
	});
}

export function passkeyStepUpInit(accountId: string) {
	return apiFetch<PasskeyChallenge>('/v1/auth/step-up/passkey/init', { method: 'POST', accountId, skipReauth: true });
}
