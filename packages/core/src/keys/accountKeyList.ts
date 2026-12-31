import type { AccountKey, AccountKeyListResponse } from '$core/api/types';
import { decodeStrictBase64 } from '$core/directory/statement';
import type { LoadAccountKeysArgs } from '$core/keystore/protocol';

function listed(k: AccountKey) {
	return {
		keyVersion: k.keyVersion,
		fingerprintHex: k.keyFingerprint.toLowerCase(),
		publicKeyArmored: k.publicKeyArmored,
		encryptedPrivateKeyArmored: k.encryptedPrivateKey ?? '',
		privateState: k.privateState,
		isCurrent: k.isCurrent,
		transitions: (k.transitions ?? []).map((t) => ({
			previousKeyFingerprintHex: t.previousKeyFingerprint.toLowerCase(),
			signature: decodeStrictBase64(t.signature) ?? new Uint8Array(0)
		}))
	};
}

export function accountKeyArgs(accountId: string, list: AccountKeyListResponse): LoadAccountKeysArgs {
	return {
		accountId,
		currentVersion: list.currentVersion,
		keys: list.keys.filter((k) => (k.scope ?? 'external') === 'external').map(listed),
		pqCurrentVersion: list.currentPqVersion,
		pqKeys: list.keys.filter((k) => k.scope === 'internal-pq').map(listed)
	};
}
