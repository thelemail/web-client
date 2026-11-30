/// <reference lib="webworker" />

import * as openpgp from 'openpgp';
import { KeyMaterialError, privateMatchesMaterial, spliceIdentities } from '$core/keys/keyMaterial';
import { reformatWithUserIDs, uidCertificationsPostdateCreation } from '$core/keys/pgpKeys';
import { planUids } from '$core/keys/uidPlan';
import { historyKeys } from '$core/keystore/productkeys/convert';
import { bytesEqual, keyId, sha256 } from '$core/keystore/productkeys/encoding';
import { fingerprintBytes } from '$core/keystore/productkeys/pgp';
import { putVault } from '../idb';
import type { VaultRecord } from '../idb';
import type { CommitReformattedKeyArgs, CommitReformattedKeyResponse, ReformatKeyWithUidsArgs, ReformatKeyWithUidsResponse } from '../protocol';
import { broadcast, cachedRecords, fingerprintHexOf, storedAccountKeys, vaults } from './state';

async function currentMaterial(accountId: string, key: openpgp.PrivateKey, events: Uint8Array[]): Promise<Uint8Array | null> {
	const id = keyId(accountId, fingerprintBytes(key));
	const introduced = historyKeys(events).find((h) => h.keyId === id);
	if (!introduced) return null;
	return bytesEqual(await sha256(introduced.publicKeyBytes), introduced.publicKeyHash) ? introduced.publicKeyBytes : null;
}

export async function handleReformatKeyWithUids(
	args: ReformatKeyWithUidsArgs
): Promise<ReformatKeyWithUidsResponse> {
	const v = vaults.get(args.accountId);
	if (!v) {
		return { ok: false, code: 'locked' };
	}
	if (!v.keyPassword) {
		return { ok: false, code: 'no_key_password' };
	}
	const currentUids = v.privateKey.users
		.map((u) => u.userID?.userID ?? '')
		.filter((s) => s.length > 0);
	const { emails, unchanged } = planUids(args.emails, currentUids);
	if (emails.length === 0) {
		return { ok: false, code: 'no_emails' };
	}
	try {
		const material = await currentMaterial(args.accountId, v.privateKey, args.historyEvents);
		if (!material) {
			return { ok: false, code: 'no_history' };
		}
		const drifted = !(await privateMatchesMaterial(material, v.armoredEncryptedPrivateKey));
		if (unchanged && !drifted && !uidCertificationsPostdateCreation(v.privateKey)) {
			return { ok: true, unchanged: true };
		}

		const { privateKey: certified } = await reformatWithUserIDs(
			v.privateKey,
			emails.map((email) => ({ email }))
		);
		const rebuilt = await spliceIdentities(material, certified.toPublic().write(), v.armoredEncryptedPrivateKey);
		const publicKey = await openpgp.readKey({ binaryKey: rebuilt.publicKey });
		const encrypted = await openpgp.readPrivateKey({ binaryKey: rebuilt.privateKey });
		if (publicKey.getFingerprint() !== v.privateKey.getFingerprint() || encrypted.getFingerprint() !== v.privateKey.getFingerprint()) {
			return { ok: false, code: 'fingerprint_changed' };
		}
		try {
			const unlocked = await openpgp.decryptKey({ privateKey: encrypted, passphrase: v.keyPassword });
			await unlocked.getSigningKey();
			await unlocked.getEncryptionKey();
		} catch {
			return { ok: false, code: 'unusable_key' };
		}
		const checksum = v.privateKey.keyPacket.version !== 6;
		return {
			ok: true,
			unchanged: false,
			publicKeyArmored: openpgp.armor(openpgp.enums.armor.publicKey, rebuilt.publicKey, undefined, undefined, undefined, checksum),
			encryptedPrivateKey: openpgp.armor(openpgp.enums.armor.privateKey, rebuilt.privateKey, undefined, undefined, undefined, checksum)
		};
	} catch (err) {
		if (err instanceof KeyMaterialError && err.code === 'secret_missing') {
			return { ok: false, code: 'secret_missing' };
		}
		console.warn('keystore: reformatKeyWithUids failed', err);
		return { ok: false, code: 'unknown' };
	}
}

export async function handleCommitReformattedKey(
	args: CommitReformattedKeyArgs
): Promise<CommitReformattedKeyResponse> {
	const v = vaults.get(args.accountId);
	if (!v) {
		return { ok: false, code: 'locked' };
	}
	if (!v.keyPassword) {
		return { ok: false, code: 'no_key_password' };
	}
	try {
		const encrypted = (await openpgp.readPrivateKey({
			armoredKey: args.encryptedPrivateKey
		})) as openpgp.PrivateKey;
		const unlocked = await openpgp.decryptKey({
			privateKey: encrypted,
			passphrase: v.keyPassword
		});
		if (unlocked.getFingerprint() !== v.privateKey.getFingerprint()) {
			return { ok: false, code: 'invalid' };
		}

		v.privateKey = unlocked;
		v.armoredEncryptedPrivateKey = args.encryptedPrivateKey;
		const currentFp = fingerprintHexOf(unlocked);
		const entry = v.accountKeys.get(currentFp);
		v.accountKeys.set(currentFp, {
			keyVersion: entry?.keyVersion ?? v.keyVersion,
			fingerprintHex: currentFp,
			privateKey: unlocked,
			armoredEncrypted: args.encryptedPrivateKey
		});

		const prev = cachedRecords.get(args.accountId);
		if (prev) {
			let wrappedPrivateKey = prev.wrappedPrivateKey;
			let wrapIv = prev.wrapIv;
			if (v.wrapKey && prev.wrappedPrivateKey && (prev.wrapPayloadVersion ?? 1) === 1) {
				const payload = JSON.stringify({ k: unlocked.armor(), p: v.keyPassword });
				const iv = crypto.getRandomValues(new Uint8Array(12));
				wrappedPrivateKey = new Uint8Array(
					await crypto.subtle.encrypt(
						{ name: 'AES-GCM', iv: iv as BufferSource },
						v.wrapKey,
						new TextEncoder().encode(payload) as BufferSource
					)
				);
				wrapIv = iv;
			}
			const updated: VaultRecord = {
				...prev,
				armoredEncryptedPrivateKey: args.encryptedPrivateKey,
				...storedAccountKeys(v),
				wrappedPrivateKey,
				wrapIv,
				updatedAt: Date.now()
			};
			await putVault(updated);
			cachedRecords.set(args.accountId, updated);
		}
		broadcast({ type: 'vaultChanged', accountId: v.accountId, email: v.email });
		return { ok: true };
	} catch (err) {
		console.warn('keystore: commitReformattedKey failed', err);
		return { ok: false, code: 'invalid' };
	}
}
