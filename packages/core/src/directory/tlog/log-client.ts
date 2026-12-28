import { DirectoryVerificationError, type DirectoryVerificationCode } from '../errors';
import { bytesFromBase64, bytesToBase64 } from './bytes';
import { checkCurrent, type LoggedRecord } from './current';
import { tlogIndexStore } from './index-idb';
import { epochId } from './epoch-id';
import { LeafIndex, readLogProof, type IndexStore, type LogTree } from './leaf-index';
import { SYNC_EVERY_MS, TLOG_POLICY, type TlogPolicy, type TlogRuntimePolicy } from './policy';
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

export interface LoggedStatement {
	label: string;
	statement: Uint8Array;
	tlogProof: string | null | undefined;
	records?: () => Promise<LoggedRecord[]>;
}

export interface LogSource {
	checkpoint(): Promise<string>;
	tile(path: string): Promise<Uint8Array | null>;
}

export interface LogClientOptions {
	source?: LogSource;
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

const servedLog: LogSource = {
	async checkpoint() {
		const res = await fetchLog('checkpoint');
		if (!res.ok) throw new Error(`log checkpoint answered ${res.status}`);
		return res.text();
	},
	async tile(path) {
		const res = await fetchLog(path);
		if (res.status === 404) return null;
		if (!res.ok) throw new Error(`log tile answered ${res.status}`);
		return new Uint8Array(await res.arrayBuffer());
	}
};

function acceptedTree(state: TlogLogState | null): LogTree | null {
	if (!state) return null;
	try {
		const rootHash = bytesFromBase64(state.rootHashB64);
		return rootHash.length === 32 ? { treeSize: state.treeSize, rootHash } : null;
	} catch {
		return null;
	}
}

export class LogClient {
	readonly #policy: TlogPolicy;
	readonly #source: LogSource;
	readonly #indexStore: IndexStore;
	readonly #state: TlogStateStore;
	readonly #now: () => number;
	#index: Promise<LeafIndex> | null = null;
	#syncedAt = -Infinity;
	#running: Promise<void> | null = null;

	constructor(policy: TlogPolicy, options: LogClientOptions = {}) {
		this.#policy = policy;
		this.#source = options.source ?? servedLog;
		this.#indexStore = options.index ?? tlogIndexStore;
		this.#state = options.state ?? tlogStateStore;
		this.#now = options.now ?? Date.now;
	}

	async sync(maxAgeMs: number): Promise<void> {
		const age = this.#now() - this.#syncedAt;
		if (age >= 0 && age < maxAgeMs) return;
		this.#running ??= this.#state
			.exclusive(() => this.#update())
			.catch((e: unknown) => {
				throw this.#unavailable(e);
			})
			.finally(() => {
				this.#running = null;
			});
		await this.#running;
	}

	async check(input: LoggedStatement): Promise<TlogProofDetails> {
		if (!input.tlogProof) await this.sync(SYNC_EVERY_MS);
		const proof = readLogProof(this.#policy, input.tlogProof);
		const matches = await this.#withFreshLeaves((index) => index.matches(input.label, proof, this.#seconds()));
		let verdict = await checkCurrent(matches, input.label, input.statement, null);
		if (verdict.recordsNeeded) {
			const records = await (input.records ?? (() => labelRecords(input.label)))().catch((e: unknown) => {
				throw this.#unavailable(e);
			});
			verdict = await checkCurrent(matches, input.label, input.statement, records);
		}
		if (verdict.recordsNeeded) throw this.#unavailable(new Error('log records were not loaded'));
		return {
			origin: this.#policy.origin,
			treeSize: matches.checkpoint.treeSize,
			leafIndex: verdict.leafIndex,
			validWitnessCount: matches.validWitnessCount,
			witnessThreshold: this.#policy.witnessThreshold,
			cosignatureTimestamp: matches.newestCosignature,
			trustReset: verdict.trustReset
		};
	}

	async checkAbsent(label: string, vrfProof: Uint8Array | null): Promise<void> {
		await this.#withFreshLeaves((index) => index.checkAbsent(label, vrfProof, this.#seconds()));
	}

	#seconds(): number {
		return Math.floor(this.#now() / 1000);
	}

	#unavailable(e: unknown): DirectoryVerificationError {
		if (e instanceof DirectoryVerificationError) return e;
		return new DirectoryVerificationError('tlog_index_unavailable', e instanceof Error ? e.message : 'the log cannot be read', {
			logOrigin: this.#policy.origin
		});
	}

	async #withFreshLeaves<T>(read: (index: LeafIndex) => T): Promise<T> {
		await this.sync(SYNC_EVERY_MS).catch((e: DirectoryVerificationError) => {
			if (LOG_MISBEHAVED.has(e.code)) throw e;
		});
		const index = await this.#open();
		try {
			return read(index);
		} catch (e) {
			if (!(e instanceof DirectoryVerificationError) || !NEEDS_SYNC.has(e.code)) throw e;
		}
		await this.sync(0);
		return read(index);
	}

	#open(): Promise<LeafIndex> {
		this.#index ??= LeafIndex.open(this.#policy, this.#indexStore);
		return this.#index;
	}

	async #update(): Promise<void> {
		const index = await this.#open();
		const attempt = async () => {
			const signed = await this.#source.checkpoint();
			const previous = acceptedTree(await this.#state.get(this.#policy.origin));
			return index.sync(signed, (path) => this.#source.tile(path), previous, this.#seconds());
		};
		const tree = await attempt().catch((e: unknown) => {
			if (e instanceof DirectoryVerificationError && e.code === 'tlog_index_unavailable') return attempt();
			throw e;
		});
		const now = this.#now();
		await this.#state.put({
			origin: this.#policy.origin,
			treeSize: tree.treeSize,
			rootHashB64: bytesToBase64(tree.rootHash),
			updatedAt: now
		});
		this.#syncedAt = now;
	}
}

const clients = new Map<string, LogClient>();

export function logClient(policy: TlogPolicy): LogClient {
	const key = `${epochId(policy)}:${JSON.stringify([policy.witnessVerifierKeys, policy.witnessThreshold, policy.maxCosignatureAgeSeconds, policy.joint])}`;
	let client = clients.get(key);
	if (!client) {
		client = new LogClient(policy);
		clients.set(key, client);
	}
	return client;
}

export async function verifyLogged(input: LoggedStatement, policy: TlogRuntimePolicy | null = TLOG_POLICY): Promise<void> {
	if (!policy) return;
	try {
		await logClient(policy).check(input);
	} catch (e) {
		if (policy.mode === 'enforce') throw e;
	}
}
