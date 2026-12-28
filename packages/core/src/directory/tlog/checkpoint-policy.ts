import { DirectoryVerificationError } from '../errors';
import { parseCheckpoint, type Checkpoint } from './checkpoint';
import { parseWitnessPolicy, verifyCosignature } from './cosignature';
import { findSignatures, parseVerifierKey, verifyNoteSignature, type VerifierKey } from './note';
import type { TlogPolicy, WitnessSet } from './policy';

export const FORWARD_SKEW_SECONDS = 300;

export interface VerifiedCheckpoint {
	checkpoint: Checkpoint;
	validWitnessCount: number;
	newestCosignature?: number;
	quorumCosignature: number;
}

export function witnessSets(policy: TlogPolicy): { keys: VerifierKey[]; threshold: number }[] {
	const parse = (set: WitnessSet) => ({
		keys: parseWitnessPolicy(set.witnessVerifierKeys, set.witnessThreshold),
		threshold: set.witnessThreshold
	});
	const joint = policy.joint ?? [];
	if (joint.some((set) => set.witnessThreshold > policy.witnessThreshold)) {
		throw new Error('witness threshold is below the one it replaces');
	}
	return [policy, ...joint].map(parse);
}

export function logSignedCheckpoint(signed: string, policy: TlogPolicy): Checkpoint {
	const refuse = (message: string, details = {}) =>
		new DirectoryVerificationError('tlog_checkpoint_unverified', message, { logOrigin: policy.origin, ...details });
	let checkpoint: Checkpoint;
	let logKey: VerifierKey;
	try {
		checkpoint = parseCheckpoint(signed);
		logKey = parseVerifierKey(policy.logVerifierKey);
	} catch (e) {
		throw refuse(e instanceof Error ? e.message : 'cannot parse checkpoint');
	}
	if (checkpoint.origin !== policy.origin) {
		throw refuse(`checkpoint origin ${checkpoint.origin} != pinned ${policy.origin}`, { logOrigin: checkpoint.origin });
	}
	const signatures = findSignatures(checkpoint.note, logKey);
	if (signatures.length === 0 || !signatures.every((sig) => verifyNoteSignature(sig, logKey, checkpoint.note.text))) {
		throw refuse('checkpoint is not signed by the pinned log key', { treeSize: checkpoint.treeSize });
	}
	return checkpoint;
}

export function verifyCheckpoint(signed: string, policy: TlogPolicy, nowSeconds: number): VerifiedCheckpoint {
	const checkpoint = logSignedCheckpoint(signed, policy);
	let sets: ReturnType<typeof witnessSets>;
	try {
		sets = witnessSets(policy);
	} catch (e) {
		throw new DirectoryVerificationError('tlog_policy_invalid', e instanceof Error ? e.message : 'invalid witness policy', {
			logOrigin: policy.origin,
			witnessThreshold: policy.witnessThreshold
		});
	}
	const [current] = sets.map((set) => tally(checkpoint, set, policy, nowSeconds));
	return {
		checkpoint,
		validWitnessCount: current.fresh.length,
		newestCosignature: current.fresh[0],
		quorumCosignature: current.quorum
	};
}

function tally(
	checkpoint: Checkpoint,
	set: { keys: VerifierKey[]; threshold: number },
	policy: TlogPolicy,
	nowSeconds: number
): { fresh: number[]; quorum: number } {
	const details = { logOrigin: policy.origin, treeSize: checkpoint.treeSize, witnessThreshold: set.threshold };
	const isFresh = (t: number) =>
		nowSeconds - t <= policy.maxCosignatureAgeSeconds && t - nowSeconds <= FORWARD_SKEW_SECONDS;
	const newest: number[] = [];
	const fresh: number[] = [];
	for (const key of set.keys) {
		const timestamps = findSignatures(checkpoint.note, key).map((sig) => {
			const timestamp = verifyCosignature(sig, key, checkpoint.note.text);
			if (timestamp === null) {
				throw new DirectoryVerificationError(
					'tlog_checkpoint_unverified',
					`checkpoint carries an invalid cosignature from witness ${key.name}`,
					details
				);
			}
			return timestamp;
		});
		if (timestamps.length === 0) continue;
		newest.push(Math.max(...timestamps));
		const counted = timestamps.filter(isFresh);
		if (counted.length > 0) fresh.push(Math.max(...counted));
	}
	if (newest.length < set.threshold) {
		throw new DirectoryVerificationError(
			'tlog_witness_policy_unmet',
			`${newest.length} valid witness cosignatures, need ${set.threshold}`,
			{ ...details, validWitnessCount: newest.length }
		);
	}
	if (fresh.length < set.threshold) {
		throw new DirectoryVerificationError(
			'tlog_checkpoint_stale',
			`${fresh.length} of ${newest.length} valid witness cosignatures inside freshness window, need ${set.threshold}`,
			{ ...details, validWitnessCount: fresh.length, cosignatureTimestamp: Math.max(...newest) }
		);
	}
	fresh.sort((a, b) => b - a);
	return { fresh, quorum: fresh[Math.max(set.threshold, 1) - 1] ?? 0 };
}
