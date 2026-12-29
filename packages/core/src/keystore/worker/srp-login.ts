/// <reference lib="webworker" />

import * as openpgp from 'openpgp';
import { AUTH_VERSION, computeKeyPassword, getSrp } from '@protontech/crypto/srp';
import { putVault } from '../idb';
import type { VaultRecord } from '../idb';
import type {
	CompleteLoginUnlockArgs,
	CompleteLoginUnlockResponse,
	PrepareLoginArgs,
	PrepareLoginResponse,
	VerifyLoginProofArgs,
	VerifyLoginProofResponse
} from '../protocol';
import type { VaultState } from './state';
import {
	PENDING_LOGIN_TTL_MS,
	vaults,
	cachedRecords,
	ensureCryptoReady,
	broadcast,
	wipe,
	seedAccountKeys,
	constantTimeEqual,
	pendingFlows
} from './state';

export async function handlePrepareLogin(args: PrepareLoginArgs): Promise<PrepareLoginResponse> {
	await ensureCryptoReady();
	const proofs = await getSrp(
		{
			Version: AUTH_VERSION,
			Modulus: args.modulus,
			ServerEphemeral: args.serverPublicEphemeral,
			Salt: args.salt
		},
		{ username: args.email, password: args.password }
	);
	pendingFlows.login = {
		email: args.email,
		password: args.password,
		expectedServerProof: proofs.expectedServerProof,
		proofVerified: false,
		verifiedAt: null
	};
	return {
		clientPublicEphemeral: proofs.clientEphemeral,
		clientProof: proofs.clientProof
	};
}

export function handleVerifyLoginProof(args: VerifyLoginProofArgs): VerifyLoginProofResponse {
	const pending = pendingFlows.login;
	if (!pending) {
		return { ok: false, code: 'no_pending_login' };
	}
	if (!constantTimeEqual(args.serverProof, pending.expectedServerProof)) {
		wipe(pending.password);
		pendingFlows.login = null;
		return { ok: false, code: 'invalid_credentials' };
	}
	pending.proofVerified = true;
	pending.verifiedAt = Date.now();
	return { ok: true };
}

export function handleAbandonLogin(): void {
	if (pendingFlows.login) {
		wipe(pendingFlows.login.password);
		pendingFlows.login = null;
	}
}

export async function handleCompleteLoginUnlock(
	args: CompleteLoginUnlockArgs
): Promise<CompleteLoginUnlockResponse> {
	const pending = pendingFlows.login;
	if (!pending) {
		return { ok: false, code: 'no_pending_login' };
	}
	if (!pending.proofVerified || pending.verifiedAt === null) {
		return { ok: false, code: 'proof_not_verified' };
	}
	if (Date.now() - pending.verifiedAt > PENDING_LOGIN_TTL_MS) {
		wipe(pending.password);
		pendingFlows.login = null;
		return { ok: false, code: 'no_pending_login' };
	}
	pendingFlows.login = null;

	try {
		const passphrase = await computeKeyPassword(pending.password, args.keySalt);
		const armored = args.encryptedPrivateKey;
		const privateKey = await openpgp.readPrivateKey({ armoredKey: armored });
		const unlocked = await openpgp.decryptKey({ privateKey, passphrase });

		const record: VaultRecord = {
			accountId: args.accountId,
			email: pending.email,
			authScheme: 'srp_v1',
			srpSalt: args.srpSalt,
			keySalt: args.keySalt,
			armoredEncryptedPrivateKey: armored,
			updatedAt: Date.now()
		};
		await putVault(record);
		cachedRecords.set(args.accountId, record);

		const v: VaultState = {
			accountId: args.accountId,
			email: pending.email,
			authScheme: 'srp_v1',
			srpSalt: args.srpSalt,
			keySalt: args.keySalt,
			armoredEncryptedPrivateKey: armored,
			privateKey: unlocked,
			keyPassword: passphrase,
			accountKeys: new Map(),
			keyVersion: 1,
			aliasKeys: new Map(),
			aliasCurrent: new Map()
		};
		await seedAccountKeys(v);
		vaults.set(args.accountId, v);

		wipe(pending.password);
		broadcast({ type: 'vaultChanged', accountId: v.accountId, email: v.email });
		return { ok: true, accountId: v.accountId, email: v.email };
	} catch (err) {
		wipe(pending.password);
		console.warn('keystore: completeLoginUnlock failed', err);
		return { ok: false, code: 'invalid_credentials' };
	}
}
