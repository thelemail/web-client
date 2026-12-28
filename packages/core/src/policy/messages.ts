import { ApiCallError } from '$core/api/types';
import { PROFILE_STOPPED } from '$core/keystore/restrictions';
import { m } from '$paraglide/messages.js';
import { KEY_CHANGES_PAUSED, SENDING_PAUSED, TRUST_RESET } from './live';

const COPY: Record<string, () => string> = {
	[SENDING_PAUSED]: () => m.crypto_sending_paused(),
	[KEY_CHANGES_PAUSED]: () => m.crypto_key_changes_paused(),
	[TRUST_RESET]: () => m.crypto_trust_reset_body(),
	[PROFILE_STOPPED]: () => m.crypto_profile_stopped()
};

export class CryptoPolicyError extends Error {
	constructor(
		readonly code: string,
		message: string
	) {
		super(message);
		this.name = 'CryptoPolicyError';
	}
}

export function cryptoPolicyError(code: string): CryptoPolicyError | null {
	const copy = Object.hasOwn(COPY, code) ? COPY[code] : undefined;
	return copy ? new CryptoPolicyError(code, copy()) : null;
}

export function isPaused(err: unknown): boolean {
	return err instanceof CryptoPolicyError && err.code !== PROFILE_STOPPED;
}

export function isProfileStopped(err: unknown): boolean {
	if (err instanceof ApiCallError) return err.envelope?.error?.code === PROFILE_STOPPED;
	return err instanceof CryptoPolicyError && err.code === PROFILE_STOPPED;
}

export function cryptoPolicyMessage(err: unknown): string | null {
	if (isProfileStopped(err)) return m.crypto_profile_stopped();
	return err instanceof CryptoPolicyError ? err.message : null;
}
