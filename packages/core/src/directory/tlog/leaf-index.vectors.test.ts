// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { bytesFromBase64 } from './bytes';
import vectors from '../../interop/vectors/tlog-index.json';

vi.mock('../signing-key', async () => {
	const { readKey } = await import('openpgp');
	const { default: file } = await import('../../interop/vectors/tlog-index.json');
	return {
		DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED: file.directorySigningKey,
		DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX: (await readKey({ armoredKey: file.directorySigningKey })).getFingerprint()
	};
});

import { DirectoryVerificationError } from '../errors';
import { checkCurrent } from './current';
import { singleEpoch } from './epochs';
import { LeafIndex, readLogProof, type IndexHead, type IndexStore } from './leaf-index';
import type { TlogPolicy } from './policy';

interface Step {
	op: string;
	nowUnix?: number;
	checkpoint?: string;
	tiles?: string;
	previous?: { treeSize: number; rootHash: string };
	label?: string;
	tlogProof?: string;
	vrfProof?: string;
	statement?: string;
	records?: { index: number; record: string; signature: string }[] | null;
	policy?: string;
	expect?: string;
	treeSize?: number;
	recordsNeeded?: boolean;
	trustReset?: boolean;
}

const policies = vectors.policies as unknown as Record<string, TlogPolicy>;
const tileSets = vectors.tiles as unknown as Record<string, Record<string, string>>;

function memoryStore() {
	let head: IndexHead | null = null;
	let tiles: Uint8Array[] = [];
	const store: IndexStore = {
		head: async () => head,
		tiles: async () => tiles,
		save: async (next, firstTile, added) => {
			head = next;
			tiles = [...tiles.slice(0, firstTile), ...added];
		}
	};
	return { store, corrupt: () => (tiles[0][tiles[0].length >> 1] ^= 1) };
}

describe('leaf index agrees with trust', () => {
	for (const c of vectors.cases as { name: string; policy: string; steps: Step[] }[]) {
		it(c.name, async () => {
			const { store, corrupt } = memoryStore();
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			let index = await LeafIndex.open(singleEpoch(policies[c.policy]), store);

			const run = async (step: Step): Promise<void> => {
				if (step.op === 'sync') {
					const previous = step.previous
						? { treeSize: step.previous.treeSize, rootHash: bytesFromBase64(step.previous.rootHash) }
						: null;
					const fetchTile = async (path: string) => {
						const tile = tileSets[step.tiles!][path];
						return tile ? bytesFromBase64(tile) : null;
					};
					const tree = await index.sync(step.checkpoint!, fetchTile, previous, step.nowUnix!);
					expect(tree.treeSize).toBe(step.treeSize);
				} else if (step.op === 'check') {
					const matches = index.matches(step.label!, readLogProof(policies[c.policy], step.tlogProof), step.nowUnix!);
					const records = step.records?.map((r) => ({
						index: r.index,
						record: bytesFromBase64(r.record),
						signature: bytesFromBase64(r.signature)
					}));
					const verdict = await checkCurrent(matches, step.label!, bytesFromBase64(step.statement!), records ?? null);
					expect(verdict.recordsNeeded).toBe(step.recordsNeeded ?? false);
					if (!verdict.recordsNeeded) expect(verdict.trustReset).toBe(step.trustReset ?? false);
				} else {
					index.checkAbsent(step.label!, step.vrfProof ? bytesFromBase64(step.vrfProof) : null, step.nowUnix!);
				}
			};

			for (const [i, step] of c.steps.entries()) {
				if (step.op === 'corrupt') {
					corrupt();
				} else if (step.op === 'reopen') {
					index = await LeafIndex.open(singleEpoch(policies[step.policy ?? c.policy]), store);
				} else if (step.expect === 'ok') {
					await run(step);
				} else {
					const err = await run(step).then(
						() => null,
						(e: unknown) => e
					);
					expect(err, `step ${i}`).toBeInstanceOf(DirectoryVerificationError);
					expect((err as DirectoryVerificationError).code, `step ${i}`).toBe(step.expect);
				}
			}
		});
	}
});
