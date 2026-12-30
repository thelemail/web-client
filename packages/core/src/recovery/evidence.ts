import { accountStateLabel, parseAccountState } from '$core/directory/accountState';
import { signedByDirectory } from '$core/directory/signature';
import { wasDirectorySigner } from '$core/directory/signers';
import { verifyArchived } from '$core/directory/tlog/archived';
import { bytesToHex } from '$core/directory/tlog/bytes';
import { singleEpoch } from '$core/directory/tlog/epochs';
import { logPolicy } from '$core/directory/tlog/live-policy';
import type { TlogPolicy } from '$core/directory/tlog/policy';
import type { RecoveryKitSummary } from '$core/keystore/protocol';

export type EvidenceStatus = 'absent' | 'confirmed' | 'unconfirmed';

export async function checkKitEvidence(
	kit: Pick<RecoveryKitSummary, 'accountId' | 'headHash' | 'capturedAt' | 'evidence'>,
	policy: TlogPolicy | null = logPolicy()
): Promise<EvidenceStatus> {
	const { evidence } = kit;
	if (!evidence) return 'absent';
	if (!policy) return 'unconfirmed';
	const record = parseAccountState(evidence.record);
	if (!record || record.accountId !== kit.accountId || record.headHash !== bytesToHex(kit.headHash)) return 'unconfirmed';
	if (!wasDirectorySigner(record.signingKeyFingerprint)) return 'unconfirmed';
	if (!(await signedByDirectory(evidence.record, evidence.signature, 'history').catch(() => false))) return 'unconfirmed';
	const at = Date.parse(kit.capturedAt) / 1000;
	for (const epoch of (policy.epochs ?? [singleEpoch(policy)]).toReversed()) {
		try {
			verifyArchived(epoch, accountStateLabel(record.accountId), evidence.record, evidence.inclusionProof, at);
			return 'confirmed';
		} catch {
			continue;
		}
	}
	return 'unconfirmed';
}
