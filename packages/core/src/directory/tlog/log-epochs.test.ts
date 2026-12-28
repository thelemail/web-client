// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import vectors from '../../interop/vectors/tlog-index.json';
import { bytesFromBase64 } from './bytes';

vi.mock('../signing-key', async () => {
	const { readKey } = await import('openpgp');
	const { default: file } = await import('../../interop/vectors/tlog-index.json');
	return {
		DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED: file.directorySigningKey,
		DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX: (await readKey({ armoredKey: file.directorySigningKey })).getFingerprint()
	};
});
vi.mock('./policy', () => ({ TLOG_POLICY: null, SYNC_EVERY_MS: 300_000 }));

import { parseCheckpoint } from './checkpoint';
import type { LoggedRecord } from './current';
import type { IndexHead, IndexStore, LogTree } from './leaf-index';
import { LogClient, type LogSource } from './log-client';
import type { TlogPolicy } from './policy';
import { parseTlogProof } from './proof';
import { exclusiveInTab, type TlogLogState } from './state-idb';

interface Step {
	op: string;
	nowUnix: number;
	checkpoint: string;
	tiles: string;
	label: string;
	tlogProof: string;
	vrfProof: string;
	statement: string;
	records: { index: number; record: string; signature: string }[] | null;
}

const steps = (name: string, op: string) =>
	(vectors.cases as unknown as { name: string; steps: Step[] }[]).find((c) => c.name === name)!.steps.filter((s) => s.op === op);

const policy = vectors.policies.current as unknown as TlogPolicy;
const tiles = vectors.tiles as unknown as Record<string, Record<string, string>>;
const main = steps('single entry', 'sync')[0];
const latest = steps('latest directory version', 'check')[0];
const unlogged = steps('account without a logged head', 'absent')[0];
const label = latest.label;
const labelProof = parseTlogProof(latest.tlogProof).extra!;
const { treeSize, rootHash } = parseCheckpoint(main.checkpoint);

const records = (epoch?: string): LoggedRecord[] =>
	latest.records!.map((r) => ({ epoch, index: r.index, record: bytesFromBase64(r.record), signature: bytesFromBase64(r.signature) }));

let heads: Map<string, IndexHead>;
let leaves: Map<string, Uint8Array[]>;
let states: Map<string, TlogLogState>;
let closedReads: number;

function client(final: LogTree, first: LogTree = { treeSize, rootHash }): LogClient {
	const index: IndexStore = {
		head: async (epoch) => heads.get(epoch) ?? null,
		tiles: async (epoch) => leaves.get(epoch) ?? [],
		save: async (head, firstTile, added) => {
			heads.set(head.epoch, head);
			leaves.set(head.epoch, [...(leaves.get(head.epoch) ?? []).slice(0, firstTile), ...added]);
		}
	};
	const source = (closed: boolean): LogSource => ({
		checkpoint: async () => {
			if (closed) closedReads++;
			return main.checkpoint;
		},
		tile: async (path) => (tiles[main.tiles][path] ? bytesFromBase64(tiles[main.tiles][path]) : null)
	});
	const epochs = [
		{ id: 'closed', policy, first: null, final },
		{ id: 'open', policy, first, final: null }
	];
	return new LogClient(
		{ ...policy, epochs },
		{
			index,
			source: source(false),
			closedSource: () => source(true),
			state: { get: async (key) => states.get(key) ?? null, put: async (s) => void states.set(s.origin, s), exclusive: exclusiveInTab },
			now: () => main.nowUnix * 1000
		}
	);
}

const statement = (labelProofs: Record<string, Uint8Array>, served: LoggedRecord[]) => ({
	label,
	statement: bytesFromBase64(latest.statement),
	tlogProof: latest.tlogProof,
	labelProofs,
	records: async () => served
});

beforeEach(() => {
	heads = new Map();
	leaves = new Map();
	states = new Map();
	closedReads = 0;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('a label across two logs', () => {
	const whole = { treeSize, rootHash };

	it('counts the entries of the closed log', async () => {
		const log = client(whole);
		await expect(log.check(statement({ closed: labelProof }, [...records('closed'), ...records()]))).resolves.toMatchObject({ treeSize });
		await expect(log.check(statement({ closed: labelProof }, records()))).rejects.toMatchObject({ code: 'tlog_records_incomplete' });
	});

	it('needs a label proof for the closed log', async () => {
		await expect(client(whole).check(statement({}, records()))).rejects.toMatchObject({ code: 'tlog_proof_missing' });
		await expect(client(whole).checkAbsent(unlogged.label, bytesFromBase64(unlogged.vrfProof))).rejects.toMatchObject({ code: 'tlog_proof_missing' });
	});

	it('shows absence only when both logs are empty for the label', async () => {
		const proof = bytesFromBase64(unlogged.vrfProof);
		await client(whole).checkAbsent(unlogged.label, proof, { closed: proof });
		await expect(client(whole).checkAbsent(label, labelProof, { closed: labelProof })).rejects.toMatchObject({ code: 'tlog_not_current' });
	});

	it('refuses a closed log that ends in another tree', async () => {
		const served = statement({ closed: labelProof }, []);
		const other = new Uint8Array(32);
		await expect(client({ treeSize: treeSize - 1, rootHash }).check(served)).rejects.toMatchObject({ code: 'tlog_checkpoint_conflict' });
		await expect(client({ treeSize, rootHash: other }).check(served)).rejects.toMatchObject({ code: 'tlog_checkpoint_conflict' });
	});

	it('refuses a new log that starts from another tree', async () => {
		const served = statement({ closed: labelProof }, []);
		const other = new Uint8Array(32);
		await expect(client(whole, { treeSize: treeSize + 1, rootHash }).check(served)).rejects.toMatchObject({ code: 'tlog_tree_rolled_back' });
		await expect(client(whole, { treeSize: treeSize - 1, rootHash: other }).check(served)).rejects.toMatchObject({ code: 'tlog_consistency_invalid' });
	});

	it('keeps the two indexes apart and reads the closed log once', async () => {
		const served = () => statement({ closed: labelProof }, [...records('closed'), ...records()]);
		await client(whole).check(served());
		await client(whole).check(served());
		expect([...heads.keys()].sort()).toEqual(['closed', 'open']);
		expect(closedReads).toBe(1);
	});
});
