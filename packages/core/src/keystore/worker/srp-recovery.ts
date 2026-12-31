/// <reference lib="webworker" />

import * as openpgp from 'openpgp';
import { lockKey } from '$core/keys/pgpKeys';
import {
	AUTH_VERSION,
	computeKeyPassword,
	generateKeySalt,
	getRandomSrpVerifier,
	getSrp
} from '@protontech/crypto/srp';
import type {
	CompleteRecoveryUnlockArgs,
	CompleteRecoveryUnlockResponse,
	PrepareCredentialResetArgs,
	PrepareCredentialResetResponse,
	PrepareRecoveryLoginArgs,
	PrepareRecoveryLoginResponse,
	VerifyRecoveryProofArgs,
	VerifyRecoveryProofResponse
} from '../protocol';
import { dropRecoveryVault } from './recovery-vault';
import { PENDING_LOGIN_TTL_MS, ensureCryptoReady, wipe, constantTimeEqual, pendingFlows } from './state';

export async function handlePrepareRecoveryLogin(
	args: PrepareRecoveryLoginArgs
): Promise<PrepareRecoveryLoginResponse> {
	await ensureCryptoReady();
	const proofs = await getSrp(
		{
			Version: AUTH_VERSION,
			Modulus: args.modulus,
			ServerEphemeral: args.serverPublicEphemeral,
			Salt: args.salt
		},
		{ username: args.email, password: args.phrase }
	);
	pendingFlows.recoveryLogin = {
		email: args.email,
		phrase: args.phrase,
		expectedServerProof: proofs.expectedServerProof,
		proofVerified: false,
		verifiedAt: null
	};
	return {
		clientPublicEphemeral: proofs.clientEphemeral,
		clientProof: proofs.clientProof
	};
}

export function handleVerifyRecoveryProof(args: VerifyRecoveryProofArgs): VerifyRecoveryProofResponse {
	const pending = pendingFlows.recoveryLogin;
	if (!pending) {
		return { ok: false, code: 'no_pending_recovery' };
	}
	if (!constantTimeEqual(args.serverProof, pending.expectedServerProof)) {
		wipe(pending.phrase);
		pendingFlows.recoveryLogin = null;
		return { ok: false, code: 'invalid_credentials' };
	}
	pending.proofVerified = true;
	pending.verifiedAt = Date.now();
	return { ok: true };
}

export async function handleCompleteRecoveryUnlock(
	args: CompleteRecoveryUnlockArgs
): Promise<CompleteRecoveryUnlockResponse> {
	const pending = pendingFlows.recoveryLogin;
	if (!pending) {
		return { ok: false, code: 'no_pending_recovery' };
	}
	if (!pending.proofVerified || pending.verifiedAt === null) {
		return { ok: false, code: 'proof_not_verified' };
	}
	if (Date.now() - pending.verifiedAt > PENDING_LOGIN_TTL_MS) {
		wipe(pending.phrase);
		pendingFlows.recoveryLogin = null;
		return { ok: false, code: 'no_pending_recovery' };
	}
	pendingFlows.recoveryLogin = null;

	try {
		const passphrase = await computeKeyPassword(pending.phrase, args.keySalt);
		const privateKey = await openpgp.readPrivateKey({ armoredKey: args.encryptedPrivateKey });
		const unlocked = await openpgp.decryptKey({ privateKey, passphrase });

		pendingFlows.reset = {
			email: pending.email,
			privateKey: unlocked,
			expiresAt: Date.now() + args.resetTokenExpiresInSeconds * 1000 - 10_000
		};
		wipe(pending.phrase);
		return { ok: true };
	} catch (err) {
		wipe(pending.phrase);
		console.warn('keystore: completeRecoveryUnlock failed', err);
		return { ok: false, code: 'invalid_credentials' };
	}
}

export async function handlePrepareCredentialReset(
	args: PrepareCredentialResetArgs
): Promise<PrepareCredentialResetResponse> {
	const p = pendingFlows.reset;
	if (!p) {
		return { ok: false, code: 'no_pending_reset' };
	}
	if (Date.now() > p.expiresAt) {
		pendingFlows.reset = null;
		return { ok: false, code: 'reset_expired' };
	}
	await ensureCryptoReady();

	const keySalt = generateKeySalt();
	const passphrase = await computeKeyPassword(args.newPassword, keySalt);
	const encrypted = await lockKey(p.privateKey, passphrase);

	const { salt: srpSalt, verifier: srpVerifier } = await getRandomSrpVerifier(
		{ Modulus: args.modulus },
		{ username: p.email, password: args.newPassword }
	);

	return {
		ok: true,
		srpSalt,
		srpVerifier,
		keySalt,
		encryptedPrivateKey: encrypted.armor()
	};
}

export function handleDiscardRecovery(): void {
	dropRecoveryVault();
	pendingFlows.recoveryLogin = null;
	pendingFlows.reset = null;
}
