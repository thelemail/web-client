import { encodeCanonical, parseJson, type Json } from '../../keystore/productkeys/canonical';
import { DirectoryVerificationError, type DirectoryVerificationCode } from '../errors';
import { bytesEqual, bytesFromBase64 } from './bytes';
import type { Checkpoint } from './checkpoint';
import { verifyCheckpoint, witnessSets, type VerifiedCheckpoint } from './checkpoint-policy';
import { epochId } from './epoch-id';
import type { LogTree } from './leaf-index';
import { findSignatures, parseNote, parseVerifierKey, verifyNoteSignature } from './note';
import type { TlogPolicy, WitnessSet } from './policy';

const HANDOFF_HEADER = 'thelemail-log-handoff/v1\n';
const MAX_EPOCHS = 16;
const MAX_COSIGNATURE_AGE = 86_400;

export interface LogPolicyEpoch extends TlogPolicy {
	handoff: string;
}

export interface LogEpoch {
	id: string;
	policy: TlogPolicy;
	first: LogTree | null;
	final: LogTree | null;
}

interface HandoffSide {
	origin: string;
	logVerifierKey: string;
	vrfPublicKey: string;
	treeSize: number;
	rootHash: string;
}

export function singleEpoch(policy: TlogPolicy): LogEpoch {
	return { id: epochId(policy), policy, first: null, final: null };
}

function checkEpoch(policy: TlogPolicy): void {
	const age = policy.maxCosignatureAgeSeconds;
	if (age < 1 || age > MAX_COSIGNATURE_AGE) throw new Error('cosignature age is out of range');
	if (policy.origin === '') throw new Error('the log has no origin');
	parseVerifierKey(policy.logVerifierKey);
	if (bytesFromBase64(policy.vrfPublicKey).length !== 32) throw new Error('the log label key is malformed');
	witnessSets(policy);
	const sets: WitnessSet[] = [policy, ...(policy.joint ?? [])];
	for (const { witnessThreshold, witnessVerifierKeys } of sets) {
		const keys = witnessVerifierKeys?.length ?? 0;
		if (witnessThreshold < 2 || witnessThreshold * 2 <= keys) throw new Error(`${witnessThreshold} of ${keys} witnesses is not a majority`);
	}
}

function treeOf(side: HandoffSide): LogTree {
	const rootHash = bytesFromBase64(side.rootHash);
	if (!Number.isSafeInteger(side.treeSize) || side.treeSize < 1 || rootHash.length !== 32) throw new Error('malformed tree');
	return { treeSize: side.treeSize, rootHash };
}

function side(value: unknown, policy: TlogPolicy): HandoffSide {
	const { treeSize, rootHash } = (value ?? {}) as Record<string, unknown>;
	if (typeof treeSize !== 'number' || typeof rootHash !== 'string') throw new Error('malformed tree');
	const { origin, logVerifierKey, vrfPublicKey } = policy;
	return { origin, logVerifierKey, vrfPublicKey, treeSize, rootHash };
}

export function verifyHandoff(signed: string, previous: TlogPolicy, next: TlogPolicy): { final: LogTree; first: LogTree } {
	const note = parseNote(signed);
	for (const policy of [previous, next]) {
		const key = parseVerifierKey(policy.logVerifierKey);
		const signatures = findSignatures(note, key);
		if (signatures.length === 0 || !signatures.every((sig) => verifyNoteSignature(sig, key, note.text))) {
			throw new Error(`the handoff is not signed by ${policy.logVerifierKey}`);
		}
	}
	if (!note.text.startsWith(HANDOFF_HEADER)) throw new Error('not a log handoff');
	const body = parseJson(note.text.slice(HANDOFF_HEADER.length)) as Record<string, unknown>;
	const named = { labels: 'same', previous: side(body?.previous, previous), next: side(body?.next, next) };
	const expected = HANDOFF_HEADER + new TextDecoder().decode(encodeCanonical(named as unknown as Json)) + '\n';
	if (note.text !== expected) throw new Error('the handoff does not name these two logs');
	return { final: treeOf(named.previous), first: treeOf(named.next) };
}

export function linkEpochs(listed: LogPolicyEpoch[], anchor: TlogPolicy): LogEpoch[] {
	if (listed.length === 0 || listed.length > MAX_EPOCHS) throw new Error('log epoch count');
	const anchorId = epochId(anchor);
	const epochs: LogEpoch[] = [];
	for (const [i, { handoff, ...policy }] of listed.entries()) {
		checkEpoch(policy);
		const id = epochId(policy);
		if (id === anchorId) {
			if (epochs.some((e) => e.id === anchorId)) throw new Error('a log is listed twice');
			if (anchor.lost) policy.lost = anchor.lost;
		}
		const epoch: LogEpoch = { id, policy, first: null, final: null };
		if (i === 0) {
			if (handoff !== '') throw new Error('the first log has a handoff');
		} else {
			const previous = epochs[i - 1];
			if (previous.id === id || previous.policy.logVerifierKey === policy.logVerifierKey) throw new Error('a handoff needs a new log key');
			const { final, first } = verifyHandoff(handoff, previous.policy, policy);
			previous.final = final;
			epoch.first = first;
		}
		epochs.push(epoch);
	}
	if (!epochs.some((e) => e.id === anchorId)) throw new Error('the log this build trusts is not listed');
	return epochs;
}

function boundary({ first, final, policy }: LogEpoch, tree: Checkpoint): void {
	const refuse = (code: DirectoryVerificationCode, message: string, known: LogTree) => {
		throw new DirectoryVerificationError(code, message, {
			logOrigin: policy.origin,
			treeSize: tree.treeSize,
			previousTreeSize: known.treeSize
		});
	};
	if (final) {
		if (tree.treeSize > final.treeSize) refuse('tlog_checkpoint_conflict', 'the log grew after it was closed', final);
		if (tree.treeSize < final.treeSize) refuse('tlog_checkpoint_behind', 'the checkpoint is older than the final tree', final);
		if (!bytesEqual(tree.rootHash, final.rootHash)) refuse('tlog_checkpoint_conflict', 'the closed log has another final tree', final);
	} else if (first) {
		if (tree.treeSize < first.treeSize) refuse('tlog_tree_rolled_back', 'the checkpoint is older than the first tree of its log', first);
		if (tree.treeSize === first.treeSize && !bytesEqual(tree.rootHash, first.rootHash)) {
			refuse('tlog_checkpoint_conflict', 'the log starts from another tree', first);
		}
	}
}

export function verifyEpochCheckpoint(signed: string, epoch: LogEpoch, nowSeconds: number): VerifiedCheckpoint {
	const policy = epoch.final ? { ...epoch.policy, maxCosignatureAgeSeconds: Infinity } : epoch.policy;
	const verified = verifyCheckpoint(signed, policy, nowSeconds);
	boundary(epoch, verified.checkpoint);
	return verified;
}
