/// <reference lib="webworker" />

import * as openpgp from 'openpgp';
import type { VaultRecord } from '../idb';
import { getVault, putVault } from '../idb';
import { derivePgpPassphrase } from '../opaque-params';
import type { VaultState } from './state';
import { broadcast, cachedRecords, seedAccountKeys, storedAccountKeys, vaults } from './state';

export interface OpenVaultInput {
	accountId: string;
	email: string;
	masterKey: Uint8Array;
	encryptedPrivateKey: string;
	credential: Pick<VaultRecord, 'authScheme' | 'wrappedMasterKey' | 'masterKeyId' | 'opaqueParamsVersion'>;
}

export async function openVault({ accountId, email, masterKey, encryptedPrivateKey, credential }: OpenVaultInput): Promise<VaultState> {
	const keyPassword = await derivePgpPassphrase(masterKey);
	const locked = await openpgp.readPrivateKey({ armoredKey: encryptedPrivateKey });
	const privateKey = await openpgp.decryptKey({ privateKey: locked, passphrase: keyPassword });

	const previous = cachedRecords.get(accountId) ?? (await getVault(accountId)) ?? undefined;
	const record: VaultRecord = {
		accountId,
		email,
		...credential,
		armoredEncryptedPrivateKey: encryptedPrivateKey,
		accountKeys: previous?.accountKeys,
		keyVersion: previous?.keyVersion,
		updatedAt: Date.now()
	};
	const v: VaultState = {
		accountId,
		email,
		...credential,
		masterKey,
		armoredEncryptedPrivateKey: encryptedPrivateKey,
		privateKey,
		keyPassword,
		accountKeys: new Map(),
		keyVersion: 1,
		aliasKeys: new Map(),
		aliasCurrent: new Map()
	};
	await seedAccountKeys(v, record);
	const persisted: VaultRecord = {
		...record,
		armoredEncryptedPrivateKey: v.armoredEncryptedPrivateKey,
		...storedAccountKeys(v)
	};
	await putVault(persisted);
	cachedRecords.set(accountId, persisted);
	vaults.set(accountId, v);
	broadcast({ type: 'vaultChanged', accountId, email });
	return v;
}
