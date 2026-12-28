import { DirectoryVerificationError, type DirectoryVerificationCode } from '../errors';
import { bytesFromBase64, bytesToBase64 } from './bytes';
import { checkCurrent, type LoggedRecord } from './current';
import { tlogIndexStore } from './index-idb';
import { epochId } from './epoch-id';
import { singleEpoch, type LogEpoch } from './epochs';
import { LeafIndex, readLogProof, type IndexStore, type LeafMatches, type LogTree } from './leaf-index';
import { logPolicy } from './live-policy';
import { SYNC_EVERY_MS, type TlogPolicy, type TlogRuntimePolicy } from './policy';
import { labelRecords } from './records';
import { tlogStateStore, type TlogLogState, type TlogStateStore } from './state-idb';

const FETCH_TIMEOUT_MS = 15_000;

export interface TlogProofDetails {
	origin: string;
	treeSize: number;
	leafIndex: number;
	validWitnessCount: number;
	witnessThreshold: number;
	cosignatureTimestamp?: number;
	trustReset: boolean;
}

export type LabelProofs = Readonly<Record<string, Uint8Array>>;

export interface LoggedStatement {
	label: string;
	statement: Uint8Array;
	tlogProof: string | null | undefined;
	labelProofs?: LabelProofs;
	records?: () => Promise<LoggedRecord[]>;
}

export interface LogSource {
	checkpoint(): Promise<string>;
	tile(path: string): Promise<Uint8Array | null>;
}

export interface LogClientOptions {
	source?: LogSource;
	closedSource?: (epoch: string) => LogSource;
	index?: IndexStore;
	state?: TlogStateStore;
	now?: () => number;
}

const NEEDS_SYNC: ReadonlySet<DirectoryVerificationCode> = new Set([
	'tlog_index_unavailable',
	'tlog_checkpoint_stale',
	'tlog_checkpoint_behind'
]);

const LOG_MISBEHAVED: ReadonlySet<DirectoryVerificationCode> = new Set([
	'tlog_checkpoint_conflict',
	'tlog_consistency_invalid',
	'tlog_tree_rolled_back'
]);

async function fetchLog(path: string): Promise<Response> {
	return fetch(`/tlog/${path}`, { credentials: 'omit', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
}

function servedLog(prefix: string): LogSource {
	return {
		async checkpoint() {
			const res = await fetchLog(`${prefix}checkpoint`);
			if (!res.ok) throw new Error(`log checkpoint answered ${res.status}`);
			return res.text();
		},
		async tile(path) {
			const res = await fetchLog(`${prefix}${path}`);
			if (res.status === 404) return null;
			if (!res.ok) throw new Error(`log tile answered ${res.status}`);
			return new Uint8Array(await res.arrayBuffer());
		}
	};
}

function acceptedTree(state: TlogLogState | null): LogTree | null {
	if (!state) return null;
	try {
		const rootHash = bytesFromBase64(state.rootHashB64);
		return rootHash.length === 32 ? { treeSize: state.treeSize, rootHash } : null;
	} catch {
		return null;
	}
}

class EpochLog {
	readonly epoch: LogEpoch;
	readonly #source: LogSource;
	readonly #indexStore: IndexStore;
	readonly #state: TlogStateStore;
	readonly #now: () => number;
	#index: Promise<LeafIndex> | null = null;
	#syncedAt = -Infinity;
	#running: Promise<void> | null = null;

	constructor(epoch: LogEpoch, source: LogSource, options: LogClientOptions) {
		this.epoch = epoch;
		this.#source = source;
		this.#indexStore = options.index ?? tlogIndexStore;
		this.#state = options.state ?? tlogStateStore;
		this.#now = options.now ?? Date.now;
	}

	async sync(maxAgeMs: number): Promise<void> {
		const age = this.#now() - this.#syncedAt;
		if (age >= 0 && age < maxAgeMs) return;
		if (this.epoch.final && (await this.#open()).isComplete) return;
		this.#running ??= this.#state
			.exclusive(() => this.#update())
			.catch((e: unknown) => {
				throw this.unavailable(e);
			})
			.finally(() => {
				this.#running = null;
			});
		await this.#running;
	}

	unavailable(e: unknown): DirectoryVerificationError {
		if (e instanceof DirectoryVerificationError) return e;
		return new DirectoryVerificationError('tlog_index_unavailable', e instanceof Error ? e.message : 'the log cannot be read', {
			logOrigin: this.epoch.policy.origin
		});
	}

	async read<T>(read: (index: LeafIndex, nowSeconds: number) => T): Promise<T> {
		await this.sync(SYNC_EVERY_MS).catch((e: DirectoryVerificationError) => {
			if (LOG_MISBEHAVED.has(e.code)) throw e;
		});
		const index = await this.#open();
		try {
			return read(index, this.#seconds());
		} catch (e) {
			if (!(e instanceof DirectoryVerificationError) || !NEEDS_SYNC.has(e.code)) throw e;
		}
		await this.sync(0);
		return read(index, this.#seconds());
	}

	#seconds(): number {
		return Math.floor(this.#now() / 1000);
	}

	#open(): Promise<LeafIndex> {
		this.#index ??= LeafIndex.open(this.epoch, this.#indexStore);
		return this.#index;
	}

	async #update(): Promise<void> {
		const index = await this.#open();
		const stateKey = this.epoch.first ? this.epoch.id : this.epoch.policy.origin;
		const attempt = async () => {
			const signed = await this.#source.checkpoint();
			const previous = acceptedTree(await this.#state.get(stateKey));
			return index.sync(signed, (path) => this.#source.tile(path), previous, this.#seconds());
		};
		const tree = await attempt().catch((e: unknown) => {
			if (e instanceof DirectoryVerificationError && e.code === 'tlog_index_unavailable') return attempt();
			throw e;
		});
		const now = this.#now();
		await this.#state.put({
			origin: stateKey,
			treeSize: tree.treeSize,
			rootHashB64: bytesToBase64(tree.rootHash),
			updatedAt: now
		});
		this.#syncedAt = now;
	}
}

export class LogClient {
	readonly #current: EpochLog;
	readonly #closed: EpochLog[];

	constructor(policy: TlogPolicy, options: LogClientOptions = {}) {
		const epochs = policy.epochs ?? [singleEpoch(policy)];
		const closedSource = options.closedSource ?? ((epoch: string) => servedLog(`closed/${epoch}/`));
		this.#closed = epochs.slice(0, -1).map((epoch) => new EpochLog(epoch, closedSource(epoch.id), options));
		this.#current = new EpochLog(epochs[epochs.length - 1], options.source ?? servedLog(''), options);
	}

	async sync(maxAgeMs: number): Promise<void> {
		await Promise.all([this.#current, ...this.#closed].map((log) => log.sync(maxAgeMs)));
	}

	async check(input: LoggedStatement): Promise<TlogProofDetails> {
		const matches = await this.#leaves(input);
		let verdict = await checkCurrent(matches, input.label, input.statement, null);
		if (verdict.recordsNeeded) {
			const records = await (input.records ?? (() => labelRecords(input.label)))().catch((e: unknown) => {
				throw this.#current.unavailable(e);
			});
			verdict = await checkCurrent(matches, input.label, input.statement, records);
		}
		if (verdict.recordsNeeded) throw this.#current.unavailable(new Error('log records were not loaded'));
		const { policy } = this.#current.epoch;
		return {
			origin: policy.origin,
			treeSize: matches.checkpoint.treeSize,
			leafIndex: verdict.leafIndex,
			validWitnessCount: matches.validWitnessCount,
			witnessThreshold: policy.witnessThreshold,
			cosignatureTimestamp: matches.newestCosignature,
			trustReset: verdict.trustReset
		};
	}

	async checkAbsent(label: string, vrfProof: Uint8Array | null, labelProofs: LabelProofs = {}): Promise<void> {
		for (const log of this.#closed) {
			await log.read((index, now) => index.checkAbsent(label, labelProofs[log.epoch.id], now));
		}
		await this.#current.read((index, now) => index.checkAbsent(label, labelProofs[this.#current.epoch.id] ?? vrfProof, now));
	}

	async #leaves({ label, tlogProof, labelProofs = {} }: LoggedStatement): Promise<LeafMatches> {
		const currentProof = labelProofs[this.#current.epoch.id];
		let matches: LeafMatches;
		if (this.#closed.length > 0 && currentProof) {
			matches = await this.#current.read((index, now) => index.labelLeaves(label, currentProof, now));
		} else {
			if (!tlogProof) await this.#current.sync(SYNC_EVERY_MS);
			const proof = readLogProof(this.#current.epoch.policy, tlogProof);
			matches = await this.#current.read((index, now) => index.matches(label, proof, now));
		}
		const earlier: LeafMatches['leaves'] = [];
		for (const log of this.#closed) {
			const { leaves } = await log.read((index, now) => index.labelLeaves(label, labelProofs[log.epoch.id], now));
			earlier.push(...leaves.map((leaf) => ({ ...leaf, epoch: log.epoch.id })));
		}
		return { ...matches, leaves: [...earlier, ...matches.leaves] };
	}
}

const clients = new Map<string, LogClient>();

export function logClient(policy: TlogPolicy): LogClient {
	const key = `${epochId(policy)}:${JSON.stringify([policy.witnessVerifierKeys, policy.witnessThreshold, policy.maxCosignatureAgeSeconds, policy.joint, policy.epochs?.map((e) => e.id)])}`;
	let client = clients.get(key);
	if (!client) {
		client = new LogClient(policy);
		clients.set(key, client);
	}
	return client;
}

export async function verifyLogged(input: LoggedStatement, policy: TlogRuntimePolicy | null = logPolicy()): Promise<void> {
	if (!policy) return;
	try {
		await logClient(policy).check(input);
	} catch (e) {
		if (policy.mode === 'enforce') throw e;
	}
}
