/// <reference lib="webworker" />

import { AUTH_VERSION, getSrp } from '@protontech/crypto/srp';
import type { PrepareDeletionProofArgs, PrepareDeletionProofResponse } from '../protocol';
import { vaults, ensureCryptoReady } from './state';

export {
	handleAbandonLogin,
	handleCompleteLoginUnlock,
	handlePrepareLogin,
	handleVerifyLoginProof
} from './srp-login';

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
