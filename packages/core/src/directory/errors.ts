import type { StatementErrorKind } from './statement';
import type { KeyTransitionErrorCode } from './key-transition';
import type { TlogProofDetails } from './tlog/log-client';

export type DirectoryVerificationCode =
	| 'signature_invalid'
	| 'address_mismatch'
	| 'fingerprint_mismatch'
	| 'algorithm_mismatch'
	| 'signing_key_mismatch'
	| 'version_rolled_back'
	| 'fingerprint_changed'
	| 'key_transition_invalid'
	| 'tlog_pending'
	| 'statement_malformed'
	| 'tlog_proof_missing'
	| 'tlog_proof_malformed'
	| 'tlog_checkpoint_unverified'
	| 'tlog_witness_policy_unmet'
	| 'tlog_policy_invalid'
	| 'tlog_checkpoint_stale'
	| 'tlog_vrf_invalid'
	| 'tlog_tree_rolled_back'
	| 'tlog_checkpoint_conflict'
	| 'tlog_consistency_unavailable'
	| 'tlog_consistency_invalid'
	| 'tlog_checkpoint_behind'
	| 'tlog_not_current'
	| 'tlog_records_incomplete'
	| 'tlog_equivocation'
	| 'tlog_record_unknown'
	| 'tlog_index_unavailable'
	| 'tlog_clock_behind'
	| 'key_material_mismatch'
	| 'mail_identity_invalid'
	| 'mail_identity_rolled_back'
	| 'scope_mismatch'
	| 'scope_profile'
	| 'pq_key_unbound'
	| 'pq_key_removed'
	| 'pq_key_changed';

export const LOG_UNREACHABLE_CODES: ReadonlySet<DirectoryVerificationCode> = new Set([
	'tlog_index_unavailable',
	'tlog_checkpoint_stale',
	'tlog_checkpoint_behind',
	'tlog_witness_policy_unmet',
	'tlog_consistency_unavailable',
	'tlog_clock_behind'
]);

export type KeyTransitionState =
	| 'absent'
	| 'account_changed'
	| 'previous_key_unavailable'
	| 'log_unverified';

export interface DirectoryVerificationDetails {
	statementAddress?: string;
	requestedAddress?: string;
	signedKeyFingerprint?: string;
	servedKeyFingerprint?: string;
	expectedSignerFingerprint?: string;
	actualSignerFingerprint?: string;
	previousFingerprint?: string;
	currentFingerprint?: string;
	previousVersion?: number;
	currentVersion?: number;
	previousVerifiedAtMillis?: number;
	keyAlgorithm?: string;
	servedKeyAlgorithm?: string;
	statementError?: StatementErrorKind | 'missing';
	statementField?: string;
	transition?: KeyTransitionState;
	transitionError?: KeyTransitionErrorCode;
	retiredAtMillis?: number;
	tlogCode?: DirectoryVerificationCode;
	logOrigin?: string;
	treeSize?: number;
	previousTreeSize?: number;
	leafIndex?: number;
	witnessThreshold?: number;
	validWitnessCount?: number;
	cosignatureTimestamp?: number;
}

export type TlogOutcome =
	| ({ state: 'verified' } & TlogProofDetails)
	| { state: 'not_configured' }
	| {
			state: 'failed';
			code: DirectoryVerificationCode;
			details: DirectoryVerificationDetails;
	  };

export class DirectoryVerificationError extends Error {
	code: DirectoryVerificationCode;
	details: DirectoryVerificationDetails;
	tlog?: TlogOutcome;
	constructor(
		code: DirectoryVerificationCode,
		message?: string,
		details: DirectoryVerificationDetails = {}
	) {
		super(message ?? code);
		this.code = code;
		this.details = details;
		this.name = 'DirectoryVerificationError';
	}
}
