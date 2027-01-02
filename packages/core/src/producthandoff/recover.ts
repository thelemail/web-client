import { appOrigin, productTarget } from '$core/products';
import { startHandoff } from './begin';

export function recoverStartUrl(email: string | null): string {
	return `${appOrigin()}/auth/start#${new URLSearchParams({ intent: 'recover', ...(email ? { hint: email } : {}) }).toString()}`;
}

export function recoverUrl(email: string | null): string {
	return `${productTarget('auth')?.origin ?? ''}/recover${email ? `?${new URLSearchParams({ email }).toString()}` : ''}`;
}

export async function recoverAtAuth(hint: string | null): Promise<never> {
	await startHandoff({ expectedAccountId: null, route: '/', remember: false, hint, intent: 'recover' });
	return new Promise<never>(() => {});
}
