import { listHeadPublications, type CryptoStateResponse } from '$core/api/productKeys';
import { accountStateLabel, parseAccountState } from '$core/directory/accountState';
import { DirectoryVerificationError, LOG_UNREACHABLE_CODES } from '$core/directory/errors';
import { logClient } from '$core/directory/tlog/log-client';
import { logPolicy } from '$core/directory/tlog/live-policy';
import type { TlogRuntimePolicy } from '$core/directory/tlog/policy';
import { verifyDirectoryRecord } from '$core/directory/verify';
import { b64ToBytes, bytesToHex } from '$core/keys/encode';
import { headHash } from '$core/keystore/productkeys/head';

export type LoggedHeadStatus = 'verified' | 'held' | 'superseded' | 'refused';

async function requireNewestHead(policy: TlogRuntimePolicy, accountId: string, state: CryptoStateResponse): Promise<void> {
	const label = accountStateLabel(accountId);
	const evidence = state.publicationEvidence;
	if (!evidence) {
		await logClient(policy).checkAbsent(label, state.logLabelProof ? b64ToBytes(state.logLabelProof) : null);
		return;
	}
	const raw = b64ToBytes(evidence.record);
	const record = parseAccountState(raw);
	const active = state.head?.version === 2 ? bytesToHex(await headHash(b64ToBytes(state.head.head))) : null;
	if (!record || record.accountId !== accountId.toLowerCase() || record.headHash !== active) {
		throw new DirectoryVerificationError('tlog_not_current', 'the logged record is not for the served head');
	}
	const outcome = await verifyDirectoryRecord({
		raw,
		signatureB64: evidence.signature,
		label,
		tlogProof: evidence.inclusionProof,
		records: async () =>
			(await listHeadPublications(accountId)).map((p) => ({
				index: p.logIndex,
				record: b64ToBytes(p.record),
				signature: b64ToBytes(p.signature)
			}))
	});
	if (outcome.state === 'failed') throw new DirectoryVerificationError(outcome.code, undefined, outcome.details);
}

export async function checkLoggedHead(accountId: string, state: CryptoStateResponse): Promise<LoggedHeadStatus> {
	const policy = logPolicy();
	if (!policy) return 'verified';
	try {
		await requireNewestHead(policy, accountId, state);
		return 'verified';
	} catch (err) {
		console.warn('account head was not confirmed by the log', err);
		if (policy.mode !== 'enforce') return 'verified';
		if (!(err instanceof DirectoryVerificationError)) return 'held';
		if (err.code === 'tlog_proof_missing' || LOG_UNREACHABLE_CODES.has(err.code)) return 'held';
		return err.code === 'tlog_not_current' ? 'superseded' : 'refused';
	}
}
