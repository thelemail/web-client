import type { VaultState } from './state';
import { onVaultGone } from './state';

const recoveries = new Map<string, { vault: VaultState; expiresAt: number }>();

export function dropRecoveryVault(accountId?: string): void {
	for (const [id, { vault }] of recoveries) {
		if (accountId && id !== accountId) continue;
		vault.masterKey?.fill(0);
		vault.masterKey = undefined;
		vault.keyPassword = '';
		recoveries.delete(id);
	}
}

export function openRecoveryVault(vault: VaultState, ttlSeconds: number): void {
	dropRecoveryVault();
	recoveries.set(vault.accountId, { vault, expiresAt: Date.now() + ttlSeconds * 1000 });
}

export function recoveryVault(accountId: string): VaultState | undefined {
	const held = recoveries.get(accountId);
	if (held && held.expiresAt <= Date.now()) dropRecoveryVault(accountId);
	return recoveries.get(accountId)?.vault;
}

onVaultGone((accountId) => dropRecoveryVault(accountId ?? undefined));
