export interface ProductTarget {
	audience: string;
	origin: string;
}

function parse(value: string | undefined): ProductTarget[] {
	if (!value) return [];
	const out: ProductTarget[] = [];
	for (const entry of value.split(',')) {
		const [audience, origin] = entry.split('=');
		if (!audience?.trim() || !origin?.trim()) continue;
		try {
			out.push({ audience: audience.trim(), origin: new URL(origin.trim()).origin });
		} catch {
			continue;
		}
	}
	return out;
}

const targets = parse(import.meta.env.PUBLIC_PRODUCT_ORIGINS);

export const currentProduct = import.meta.env.PUBLIC_THELEMAIL_PRODUCT || 'app';

export const isAuthOrigin = currentProduct === 'auth';

export const isProductVault = currentProduct !== 'app' && !isAuthOrigin;

const launched = new Set(
	String(import.meta.env.PUBLIC_LAUNCHED_PRODUCTS ?? '')
		.split(',')
		.map((name: string) => name.trim())
		.filter(Boolean)
);

export function productLaunched(audience: string): boolean {
	return launched.has(audience);
}

export function productTarget(audience: string): ProductTarget | null {
	return targets.find((t) => t.audience === audience) ?? null;
}

export function productOrigins(): ProductTarget[] {
	return [...targets];
}

export function appOrigin(): string {
	return productTarget('app')?.origin ?? '/';
}

export function mailStartUrl(accountId: string, slot: number): string {
	const fragment = new URLSearchParams({ account: accountId, route: `/u/${slot}/mail/inbox` });
	return `${appOrigin()}/auth/start#${fragment.toString()}`;
}

export function accountStartUrl(origin: string, target: { account?: string; hint?: string } = {}): string {
	return `${origin}/auth/start#${new URLSearchParams(target).toString()}`;
}

export function registerStartUrl(): string {
	return `${appOrigin()}/auth/start#intent=register`;
}

export function recoverStartUrl(email: string | null): string {
	return `${appOrigin()}/auth/start#${new URLSearchParams({ intent: 'recover', ...(email ? { hint: email } : {}) }).toString()}`;
}

export function recoverUrl(email: string | null): string {
	return `${productTarget('auth')?.origin ?? ''}/recover${email ? `?${new URLSearchParams({ email }).toString()}` : ''}`;
}

export function handOffToApp(): never {
	const target = appOrigin();
	if (typeof window !== 'undefined' && target !== '/') {
		window.location.assign(target);
	}
	return new Promise<never>(() => {}) as never;
}

export function productHost(audience: string): string {
	const origin = productTarget(audience)?.origin;
	if (!origin) return '';
	try {
		return new URL(origin).host;
	} catch {
		return '';
	}
}
