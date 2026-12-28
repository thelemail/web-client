import { sha256 } from '@noble/hashes/sha2.js';
import { DirectoryVerificationError, type DirectoryVerificationCode } from '../errors';
import { bytesEqual, bytesFromBase64, bytesToBase64, bytesToHex, concatBytes, utf8 } from './bytes';
import { FORWARD_SKEW_SECONDS, logSignedCheckpoint, verifyCheckpoint, type VerifiedCheckpoint } from './checkpoint-policy';
import { entryTile, type EntryTile, LEAF_SIZE, parseEntryBundle, TILE_WIDTH } from './entries';
import { ByteLog, HASH_SIZE, MerkleTree } from './merkle';
import type { TlogPolicy } from './policy';
import { parseTlogProof, type TlogProofBundle } from './proof';
import { vrfVerify } from './vrf';

const LEAF_FORMAT = 'thelemail-leaf/vrf-r255-beta64-sha256-record32/v1';
const BETA_SIZE = 64;
const MAX_LEAVES = 1 << 24;
const YIELD_EVERY_MS = 25;

export interface LogTree {
	treeSize: number;
	rootHash: Uint8Array;
}

export interface Leaf {
	index: number;
	recordHash: Uint8Array;
}

export interface LeafMatches extends VerifiedCheckpoint {
	leaves: Leaf[];
}

export interface IndexHead {
	origin: string;
	epoch: string;
	floor: number;
	checkpoint: string;
	treeSize: number;
	digest: string;
}

export interface IndexStore {
	head(origin: string): Promise<IndexHead | null>;
	tiles(origin: string): Promise<Uint8Array[]>;
	save(head: IndexHead, firstTile: number, tiles: Uint8Array[]): Promise<void>;
}

export type FetchTile = (path: string) => Promise<Uint8Array | null>;

function framed(...parts: Uint8Array[]): Uint8Array {
	return sha256(
		concatBytes(
			...parts.flatMap((part) => {
				const length = new Uint8Array(4);
				new DataView(length.buffer).setUint32(0, part.length);
				return [length, part];
			})
		)
	);
}

export function epochId(policy: TlogPolicy): string {
	return bytesToHex(framed(...[policy.origin, policy.logVerifierKey, policy.vrfPublicKey, LEAF_FORMAT].map(utf8)));
}

function headDigest(head: Omit<IndexHead, 'digest'>): string {
	return bytesToBase64(
		framed(...[head.origin, head.epoch, String(head.floor), String(head.treeSize), head.checkpoint].map(utf8))
	);
}

function pacer(): () => Promise<void> {
	let since = performance.now();
	return async () => {
		if (performance.now() - since < YIELD_EVERY_MS) return;
		await new Promise((resolve) => setTimeout(resolve, 0));
		since = performance.now();
	};
}

export function readLogProof(policy: TlogPolicy, tlogProof: string | null | undefined): TlogProofBundle {
	const details = { logOrigin: policy.origin };
	if (!tlogProof) throw new DirectoryVerificationError('tlog_proof_missing', 'the response has no log proof', details);
	try {
		return parseTlogProof(tlogProof);
	} catch (e) {
		throw new DirectoryVerificationError(
			'tlog_proof_malformed',
			e instanceof Error ? e.message : 'cannot parse the log proof',
			details
		);
	}
}

export class LeafIndex {
	readonly #policy: TlogPolicy;
	readonly #store: IndexStore;
	readonly #epoch: string;
	#leaves = new ByteLog();
	#merkle = new MerkleTree();
	#tree: LogTree = { treeSize: 0, rootHash: new Uint8Array(HASH_SIZE) };
	#accepted: LogTree | null = null;
	#checkpoint = '';
	#floor = 0;
	#rebuild = false;

	private constructor(policy: TlogPolicy, store: IndexStore) {
		this.#policy = policy;
		this.#store = store;
		this.#epoch = epochId(policy);
	}

	static async open(policy: TlogPolicy, store: IndexStore): Promise<LeafIndex> {
		const index = new LeafIndex(policy, store);
		try {
			await index.#load();
			return index;
		} catch (e) {
			console.warn('transparency log index is rebuilt', e);
			return new LeafIndex(policy, store);
		}
	}

	get treeSize(): number {
		return this.#tree.treeSize;
	}

	#failure(code: DirectoryVerificationCode, message: string, details = {}): DirectoryVerificationError {
		return new DirectoryVerificationError(code, message, { logOrigin: this.#policy.origin, ...details });
	}

	#ownHead(head: IndexHead | null): head is IndexHead {
		return head !== null && head.epoch === this.#epoch && head.digest === headDigest(head);
	}

	async #load(): Promise<void> {
		const head = await this.#store.head(this.#policy.origin);
		if (!head) return;
		if (!this.#ownHead(head)) throw new Error('stored index belongs to another epoch or is damaged');
		const checkpoint = logSignedCheckpoint(head.checkpoint, this.#policy);
		if (checkpoint.treeSize !== head.treeSize || head.treeSize > MAX_LEAVES) {
			throw new Error('stored index does not match its checkpoint');
		}
		const pause = pacer();
		for (const tile of await this.#store.tiles(this.#policy.origin)) {
			if (tile.length % LEAF_SIZE !== 0) throw new Error('stored tile is truncated');
			this.#stage(tile);
			await pause();
		}
		this.#truncate(Math.min(head.treeSize, this.#merkle.size));
		if (this.#merkle.size !== head.treeSize || !bytesEqual(this.#merkle.root(head.treeSize), checkpoint.rootHash)) {
			throw new Error('stored leaves do not match the checkpoint');
		}
		this.#commit({ treeSize: checkpoint.treeSize, rootHash: checkpoint.rootHash });
		this.#checkpoint = head.checkpoint;
		this.#floor = head.floor;
	}

	#stage(leaves: Uint8Array): void {
		this.#leaves.push(leaves);
		for (let at = 0; at < leaves.length; at += LEAF_SIZE) this.#merkle.append(leaves.subarray(at, at + LEAF_SIZE));
	}

	#truncate(size: number): void {
		this.#leaves.truncate(size * LEAF_SIZE);
		this.#merkle.truncate(size);
	}

	#commit(tree: LogTree): void {
		this.#tree = tree;
		this.#accepted = tree;
	}

	#discard(): void {
		this.#truncate(0);
		this.#tree = { treeSize: 0, rootHash: new Uint8Array(HASH_SIZE) };
		this.#checkpoint = '';
		this.#rebuild = false;
	}

	#checkClock(nowSeconds: number): void {
		if (this.#floor - nowSeconds > FORWARD_SKEW_SECONDS) {
			throw this.#failure('tlog_clock_behind', 'clock is behind the last accepted checkpoint', {
				cosignatureTimestamp: this.#floor
			});
		}
	}

	#checkNotOlder(target: LogTree, known: LogTree): void {
		const details = { treeSize: target.treeSize, previousTreeSize: known.treeSize };
		if (target.treeSize > known.treeSize) return;
		if (target.treeSize === known.treeSize) {
			if (bytesEqual(target.rootHash, known.rootHash)) return;
			throw this.#failure('tlog_checkpoint_conflict', 'different root at the same tree size', details);
		}
		if (target.treeSize > this.#tree.treeSize) {
			throw this.#failure('tlog_consistency_unavailable', 'the offered tree is older and its leaves are not held', details);
		}
		if (!bytesEqual(this.#merkle.root(target.treeSize), target.rootHash)) {
			throw this.#failure('tlog_tree_rolled_back', 'the offered tree is not a prefix of the accepted one', details);
		}
		throw this.#failure('tlog_checkpoint_behind', 'the offered tree is older than the accepted one', details);
	}

	#abort(message: string, rebuild: boolean): DirectoryVerificationError {
		this.#truncate(this.#tree.treeSize);
		this.#rebuild ||= rebuild;
		return this.#failure('tlog_index_unavailable', message);
	}

	async sync(signed: string, fetchTile: FetchTile, previous: LogTree | null, nowSeconds: number): Promise<LogTree> {
		const stored = await this.#store.head(this.#policy.origin).catch(() => null);
		const own = this.#ownHead(stored) ? stored : null;
		if (own) this.#floor = Math.max(this.#floor, own.floor);
		this.#checkClock(nowSeconds);
		const { checkpoint, quorumCosignature } = verifyCheckpoint(signed, this.#policy, nowSeconds);
		const target: LogTree = { treeSize: checkpoint.treeSize, rootHash: checkpoint.rootHash };
		if (target.treeSize < 1 || target.treeSize > MAX_LEAVES) {
			throw this.#failure('tlog_index_unavailable', 'checkpoint tree size is out of range');
		}
		if (this.#rebuild) this.#discard();
		const accepted = [this.#accepted, previous].filter((t): t is LogTree => t !== null);
		for (const known of accepted) this.#checkNotOlder(target, known);

		const held = this.#tree.treeSize;
		if (held < target.treeSize) await this.#fetchLeaves(target.treeSize, fetchTile);
		if (!bytesEqual(this.#merkle.root(target.treeSize), target.rootHash)) {
			throw this.#abort('leaves do not match the checkpoint root', held > 0);
		}
		for (const known of accepted) {
			if (bytesEqual(this.#merkle.root(known.treeSize), known.rootHash)) continue;
			this.#truncate(held);
			throw this.#failure('tlog_consistency_invalid', 'the accepted tree is not a prefix of the offered one', {
				treeSize: target.treeSize,
				previousTreeSize: known.treeSize
			});
		}
		this.#commit(target);
		this.#checkpoint = signed;
		this.#floor = Math.max(this.#floor, quorumCosignature);
		await this.#save(own && own.treeSize >= held ? Math.floor(held / TILE_WIDTH) : 0);
		return target;
	}

	async #fetchLeaves(treeSize: number, fetchTile: FetchTile): Promise<void> {
		const pause = pacer();
		const tiles: EntryTile[] = [];
		for (let n = Math.floor(this.#tree.treeSize / TILE_WIDTH); n * TILE_WIDTH < treeSize; n++) tiles.push(entryTile(n, treeSize));
		const load = async (tile: EntryTile) =>
			(await fetchTile(tile.path)) ?? (tile.fullPath ? await fetchTile(tile.fullPath) : null);
		const inFlight = new Map<number, Promise<Uint8Array | null | Error>>();
		for (const [i, tile] of tiles.entries()) {
			for (let j = i; j < Math.min(i + 6, tiles.length); j++) {
				if (!inFlight.has(j)) inFlight.set(j, load(tiles[j]).catch((e) => (e instanceof Error ? e : new Error('tile fetch failed'))));
			}
			const bundle = await inFlight.get(i)!;
			inFlight.delete(i);
			if (bundle === null || bundle instanceof Error) {
				throw this.#abort(bundle?.message ?? `${tile.path} is not served`, false);
			}
			let leaves: Uint8Array;
			try {
				leaves = parseEntryBundle(bundle, tile.width);
			} catch (e) {
				throw this.#abort(e instanceof Error ? e.message : 'malformed entry bundle', false);
			}
			this.#stage(leaves.subarray((this.#merkle.size % TILE_WIDTH) * LEAF_SIZE));
			await pause();
		}
	}

	async #save(firstTile: number): Promise<void> {
		const head = {
			origin: this.#policy.origin,
			epoch: this.#epoch,
			floor: this.#floor,
			checkpoint: this.#checkpoint,
			treeSize: this.#tree.treeSize
		};
		const tiles: Uint8Array[] = [];
		for (let n = firstTile; n * TILE_WIDTH < head.treeSize; n++) {
			tiles.push(this.#leaves.view(n * TILE_WIDTH * LEAF_SIZE, Math.min((n + 1) * TILE_WIDTH, head.treeSize) * LEAF_SIZE).slice());
		}
		try {
			await this.#store.save({ ...head, digest: headDigest(head) }, firstTile, tiles);
		} catch (e) {
			throw this.#failure('tlog_index_unavailable', e instanceof Error ? e.message : 'cannot store the log index');
		}
	}

	#held(nowSeconds: number): VerifiedCheckpoint {
		if (this.#tree.treeSize === 0 || this.#rebuild) {
			throw this.#failure('tlog_index_unavailable', 'no verified leaves are held');
		}
		this.#checkClock(nowSeconds);
		return verifyCheckpoint(this.#checkpoint, this.#policy, nowSeconds);
	}

	#isLost(leaf: Leaf): boolean {
		return !!this.#policy.lost?.some(
			(l) => l.index === leaf.index && bytesEqual(bytesFromBase64(l.recordHash), leaf.recordHash)
		);
	}

	#leavesOf(label: string, vrfProof: Uint8Array | null): Leaf[] {
		const name = label.trim().toLowerCase();
		const beta = vrfProof ? vrfVerify(bytesFromBase64(this.#policy.vrfPublicKey), vrfProof, utf8(name)) : null;
		if (!beta) {
			throw this.#failure('tlog_vrf_invalid', `VRF proof does not verify for ${name}`, { requestedAddress: name });
		}
		const held = this.#leaves.view(0, this.#tree.treeSize * LEAF_SIZE);
		const leaves: Leaf[] = [];
		for (let at = 0; at < held.length; at += LEAF_SIZE) {
			if (held[at] !== beta[0] || held[at + 1] !== beta[1]) continue;
			if (!bytesEqual(held.subarray(at, at + BETA_SIZE), beta)) continue;
			const leaf = { index: at / LEAF_SIZE, recordHash: held.slice(at + BETA_SIZE, at + LEAF_SIZE) };
			if (!this.#isLost(leaf)) leaves.push(leaf);
		}
		return leaves;
	}

	matches(label: string, proof: TlogProofBundle, nowSeconds: number): LeafMatches {
		const held = this.#held(nowSeconds);
		const leaves = this.#leavesOf(label, proof.extra);
		if (proof.index >= BigInt(this.#tree.treeSize)) {
			throw this.#failure('tlog_checkpoint_behind', 'the served entry is newer than the held tree', {
				treeSize: this.#tree.treeSize
			});
		}
		return { ...held, leaves };
	}

	checkAbsent(label: string, vrfProof: Uint8Array | null | undefined, nowSeconds: number): void {
		this.#held(nowSeconds);
		if (!vrfProof?.length) throw this.#failure('tlog_proof_missing', 'the response has no label proof');
		if (this.#leavesOf(label, vrfProof).length > 0) {
			throw this.#failure('tlog_not_current', 'the label has log entries', { treeSize: this.#tree.treeSize });
		}
	}
}
