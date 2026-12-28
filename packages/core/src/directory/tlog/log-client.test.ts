// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
vi.mock('./policy', () => ({ TLOG_POLICY: null, SYNC_EVERY_MS: 300_000 }));
vi.mock('$core/api/accounts', () => ({ lookupLogRecords: vi.fn() }));

import type { LoggedRecord } from './current';
import type { IndexHead, IndexStore } from './leaf-index';
import { LogClient, type LogSource } from './log-client';
import { SYNC_EVERY_MS, type TlogPolicy } from './policy';
import { exclusiveInTab, type TlogLogState, type TlogStateStore } from './state-idb';

interface Step {
	op: string;
	nowUnix: number;
	checkpoint: string;
	tiles: string;
	label: string;
	tlogProof: string;
	statement: string;
	records?: { index: number; record: string; signature: string }[];
}

const policy = vectors.policies.current as TlogPolicy;
const tileSets = vectors.tiles as unknown as Record<string, Record<string, string>>;

function steps(name: string, op: string): Step[] {
	const c = (vectors.cases as unknown as { name: string; steps: Step[] }[]).find((c) => c.name === name)!;
	return c.steps.filter((s) => s.op === op);
}

const main = steps('single entry', 'sync')[0];
const fork = steps('forked tree of the same size', 'sync').at(-1)!;
const single = steps('single entry', 'check')[0];
const latest = steps('latest directory version', 'check')[0];

function statementOf(step: Step, records?: () => Promise<LoggedRecord[]>) {
	return { label: step.label, statement: bytesFromBase64(step.statement), tlogProof: step.tlogProof, records };
}

function recordsOf(step: Step): LoggedRecord[] {
	return step.records!.map((r) => ({
		index: r.index,
		record: bytesFromBase64(r.record),
		signature: bytesFromBase64(r.signature)
	}));
}

let clock: number;
let served: Step;
let states: Map<string, TlogLogState>;
let source: { checkpoint: ReturnType<typeof vi.fn>; tile: ReturnType<typeof vi.fn> };
let stored: { head: IndexHead | null; tiles: Uint8Array[] };

function client(): LogClient {
	const index: IndexStore = {
		head: async () => stored.head,
		tiles: async () => stored.tiles,
		save: async (head, firstTile, tiles) => {
			stored = { head, tiles: [...stored.tiles.slice(0, firstTile), ...tiles] };
		}
	};
	const state: TlogStateStore = {
		get: async (origin) => states.get(origin) ?? null,
		put: async (next) => void states.set(next.origin, next),
		exclusive: exclusiveInTab
	};
	return new LogClient(policy, { source: source as unknown as LogSource, index, state, now: () => clock });
}

beforeEach(() => {
	clock = main.nowUnix * 1000;
	served = main;
	states = new Map();
	stored = { head: null, tiles: [] };
	source = {
		checkpoint: vi.fn(async () => served.checkpoint),
		tile: vi.fn(async (path: string) => {
			const tile = tileSets[served.tiles][path];
			return tile ? bytesFromBase64(tile) : null;
		})
	};
});

describe('log client', () => {
	it('needs no records for an address with one entry', async () => {
		const records = vi.fn();
		const details = await client().check(statementOf(single, records));
		expect(details).toMatchObject({ treeSize: 300, trustReset: false });
		expect(records).not.toHaveBeenCalled();
		expect(states.get(policy.origin)?.treeSize).toBe(300);
	});

	it('loads the records of an address with several entries', async () => {
		const records = vi.fn(async () => recordsOf(latest));
		await client().check(statementOf(latest, records));
		expect(records).toHaveBeenCalledOnce();
	});

	it('reads the log once for checks made together and again after the interval', async () => {
		const log = client();
		await Promise.all([log.check(statementOf(single)), log.check(statementOf(single)), log.check(statementOf(single))]);
		expect(source.checkpoint).toHaveBeenCalledOnce();
		clock += SYNC_EVERY_MS;
		await log.check(statementOf(single));
		expect(source.checkpoint).toHaveBeenCalledTimes(2);
	});

	it('keeps working from fresh leaves while the log is down, then stops', async () => {
		const log = client();
		await log.check(statementOf(single));
		source.checkpoint.mockRejectedValue(new TypeError('fetch failed'));
		clock += SYNC_EVERY_MS;
		await log.check(statementOf(single));
		clock += policy.maxCosignatureAgeSeconds * 1000;
		await expect(log.check(statementOf(single))).rejects.toMatchObject({ code: 'tlog_index_unavailable' });
	});

	it('refuses a log that shows another history, even with fresh leaves', async () => {
		const log = client();
		await log.check(statementOf(single));
		served = fork;
		clock += SYNC_EVERY_MS;
		await expect(log.check(statementOf(single))).rejects.toMatchObject({ code: 'tlog_checkpoint_conflict' });
	});

	it('remembers the accepted tree when the index is lost', async () => {
		await client().check(statementOf(single));
		stored = { head: null, tiles: [] };
		served = fork;
		await expect(client().check(statementOf(single))).rejects.toMatchObject({ code: 'tlog_checkpoint_conflict' });
	});

	it('reads a new checkpoint when a tile is gone', async () => {
		source.tile.mockResolvedValueOnce(null);
		await client().check(statementOf(single));
		expect(source.checkpoint).toHaveBeenCalledTimes(2);
	});

	it('starts from the stored leaves', async () => {
		await client().check(statementOf(single));
		source.tile.mockClear();
		await client().check(statementOf(single));
		expect(source.tile).not.toHaveBeenCalled();
	});

	it('says the log is unavailable when the records cannot be loaded', async () => {
		const records = async () => {
			throw new TypeError('fetch failed');
		};
		await expect(client().check(statementOf(latest, records))).rejects.toMatchObject({ code: 'tlog_index_unavailable' });
	});

	it('reports a missing proof while the log can be read', async () => {
		await expect(client().check({ ...statementOf(single), tlogProof: null })).rejects.toMatchObject({
			code: 'tlog_proof_missing'
		});
	});

	it('says the log is unavailable when it is down and the proof is missing', async () => {
		source.checkpoint.mockRejectedValue(new TypeError('fetch failed'));
		await expect(client().check({ ...statementOf(single), tlogProof: null })).rejects.toMatchObject({
			code: 'tlog_index_unavailable'
		});
	});
});
