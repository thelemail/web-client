import { sha256 } from '@noble/hashes/sha2.js';
import { DirectoryVerificationError } from '../errors';
import { bytesEqual, bytesFromBase64, concatBytes, utf8 } from './bytes';
import { verifyCheckpoint } from './checkpoint-policy';
import type { LogEpoch } from './epochs';
import { readLogProof } from './leaf-index';
import { vrfVerify } from './vrf';

const LEAF = new Uint8Array([0]);
const NODE = new Uint8Array([1]);

export function includes(leaf: Uint8Array, index: number, treeSize: number, path: Uint8Array[], root: Uint8Array): boolean {
	if (index >= treeSize) return false;
	let hash = sha256(concatBytes(LEAF, leaf));
	let at = index;
	let last = treeSize - 1;
	for (const sibling of path) {
		if (last === 0) return false;
		if (at % 2 === 1 || at === last) {
			hash = sha256(concatBytes(NODE, sibling, hash));
			while (at % 2 === 0 && at !== 0) {
				at = Math.floor(at / 2);
				last = Math.floor(last / 2);
			}
		} else {
			hash = sha256(concatBytes(NODE, hash, sibling));
		}
		at = Math.floor(at / 2);
		last = Math.floor(last / 2);
	}
	return last === 0 && bytesEqual(hash, root);
}

export function verifyArchived(epoch: LogEpoch, label: string, statement: Uint8Array, tlogProof: string, atSeconds: number): void {
	const { policy, first, final } = epoch;
	const proof = readLogProof(policy, tlogProof);
	const { checkpoint } = verifyCheckpoint(proof.checkpointNote, policy, atSeconds);
	for (const known of [first, final]) {
		if (known && checkpoint.treeSize === known.treeSize && !bytesEqual(checkpoint.rootHash, known.rootHash)) {
			throw new DirectoryVerificationError('tlog_checkpoint_conflict', 'the proof is for another tree');
		}
	}
	if ((first && checkpoint.treeSize < first.treeSize) || (final && checkpoint.treeSize > final.treeSize)) {
		throw new DirectoryVerificationError('tlog_checkpoint_conflict', 'the log never had a tree of this size');
	}
	const beta = proof.extra && vrfVerify(bytesFromBase64(policy.vrfPublicKey), proof.extra, utf8(label));
	if (!beta) throw new DirectoryVerificationError('tlog_vrf_invalid', `VRF proof does not verify for ${label}`);
	const index = Number(proof.index);
	if (!Number.isSafeInteger(index) || !includes(concatBytes(beta, sha256(statement)), index, checkpoint.treeSize, proof.path, checkpoint.rootHash)) {
		throw new DirectoryVerificationError('tlog_not_current', 'the statement is not in the tree');
	}
}
