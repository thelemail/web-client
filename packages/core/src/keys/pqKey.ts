import { addInternalPqKey } from '$core/api/me';
import { requireAccountHead } from '$core/auth/require-account-head';
import { keystore } from '$core/keystore/keystore-client';
import { accountKeys } from '$core/stores/accountKeys.svelte';
import { bytesToB64 } from './encode';
import { withKeyLock } from './uid-sync';

export type AddPQKeyFailure = 'prepare_failed' | 'commit_failed';

export async function addPostQuantumKey(
	accountId: string,
	emails: string[],
	opts: { skipReauth?: boolean } = {}
): Promise<{ ok: true; fingerprintHex: string } | { ok: false; code: AddPQKeyFailure }> {
	return withKeyLock(accountId, async () => {
		await requireAccountHead(accountId);
		const prepared = await keystore.prepareKeyRotation({ accountId, emails, expectedKeyVersion: 0, scope: 'internal-pq' });
		if (!prepared.ok || !prepared.proofOfPossession || prepared.transitions.length !== 1) {
			return { ok: false, code: 'prepare_failed' } as const;
		}
		const introduction = prepared.transitions[0];
		try {
			await addInternalPqKey(
				{
					publicKeyArmored: prepared.publicKeyArmored,
					encryptedPrivateKey: prepared.encryptedPrivateKey,
					introduction: { previousKeyFingerprint: introduction.previousKeyFingerprintHex, signature: bytesToB64(introduction.signature) },
					proofOfPossession: bytesToB64(prepared.proofOfPossession)
				},
				accountId,
				opts
			);
		} catch (err) {
			await keystore.abandonKeyRotation({ accountId });
			throw err;
		}
		const committed = await keystore.commitKeyRotation({ accountId, fingerprintHex: prepared.fingerprintHex, scope: 'internal-pq' });
		await accountKeys.load(accountId);
		if (!committed.ok) return { ok: false, code: 'commit_failed' } as const;
		return { ok: true, fingerprintHex: prepared.fingerprintHex } as const;
	});
}
