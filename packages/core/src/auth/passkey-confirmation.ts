import { isAuthOrigin } from '$core/products';
import { webauthnSupported } from './webauthn';

export type PasskeyConfirmation = typeof import('./passkey-step-up');

export async function passkeyConfirmation(accountId: string): Promise<PasskeyConfirmation | null> {
	if (!isAuthOrigin || !webauthnSupported()) return null;
	const confirmation = await import('./passkey-step-up');
	return (await confirmation.passkeyStepUpOffered(accountId)) ? confirmation : null;
}
