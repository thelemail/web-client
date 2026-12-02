export interface KeyMaterial {
	publicKeyArmored: string;
	fingerprintB64: string;
}

export const cachedSenderKeys = new Map<string, KeyMaterial>();

export function forgetSenderKeys(accountId: string): void {
	for (const key of [...cachedSenderKeys.keys()]) {
		if (key.startsWith(`${accountId}:`)) cachedSenderKeys.delete(key);
	}
}
