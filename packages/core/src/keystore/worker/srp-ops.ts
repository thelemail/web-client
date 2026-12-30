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
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import type {
	CompleteRecoveryUnlockArgs,
	CompleteRecoveryUnlockResponse,
	PrepareCredentialResetArgs,
	PrepareCredentialResetResponse,
	PrepareDeletionProofArgs,
	PrepareDeletionProofResponse,
	PrepareRecoveryLoginArgs,
	PrepareRecoveryLoginResponse,
	PrepareRecoverySetupArgs,
	PrepareRecoverySetupResponse,
	VerifyRecoveryProofArgs,
	VerifyRecoveryProofResponse
} from '../protocol';
import {
	PENDING_LOGIN_TTL_MS,
	vaults,
	ensureCryptoReady,
	wipe,
	constantTimeEqual,
	pendingFlows
} from './state';

export {
	handleAbandonLogin,
	handleCompleteLoginUnlock,
	handlePrepareLogin,
	handleVerifyLoginProof
} from './srp-login';

export async function handlePrepareRecoverySetup(
	args: PrepareRecoverySetupArgs
): Promise<PrepareRecoverySetupResponse> {
	const v = vaults.get(args.accountId);
	if (!v) {
		return { ok: false, code: 'locked' };
	}
	await ensureCryptoReady();

	const phrase = generateMnemonic(wordlist, 128);
	const keySalt = generateKeySalt();
	const passphrase = await computeKeyPassword(phrase, keySalt);
	const encrypted = await lockKey(v.privateKey, passphrase);

	const { salt: srpSalt, verifier: srpVerifier } = await getRandomSrpVerifier(
		{ Modulus: args.modulus },
		{ username: v.email, password: phrase }
	);

	return {
		ok: true,
		phrase,
		srpSalt,
		srpVerifier,
		keySalt,
		encryptedPrivateKey: encrypted.armor()
	};
}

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
	pendingFlows.recoveryLogin = null;
	pendingFlows.reset = null;
}

export async function handlePrepareDeletionProof(
	args: PrepareDeletionProofArgs
): Promise<PrepareDeletionProofResponse> {
	const v = vaults.get(args.accountId);
	if (!v) {
		return { ok: false, code: 'locked' };
	}
	await ensureCryptoReady();
	const proofs = await getSrp(
		{
			Version: AUTH_VERSION,
			Modulus: args.modulus,
			ServerEphemeral: args.serverPublicEphemeral,
			Salt: args.salt
		},
		{ username: v.email, password: args.password }
	);
	return {
		ok: true,
		clientPublicEphemeral: proofs.clientEphemeral,
		clientProof: proofs.clientProof,
		expectedServerProof: proofs.expectedServerProof
	};
}
