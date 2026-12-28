import { emptyState, levelOf, mergeMarks, NO_MARKS, PolicyFailure, type Marks, type PolicyLevel } from './state';
import type { HeldChain, PolicyRecord, PolicyStore } from './store';
import { PolicyUpdate, signedAtOf, type AcceptedPolicy, type PolicyAnchor } from './update';

export type FetchFile = (path: string, maxBytes: number) => Promise<Uint8Array | null>;

export interface PolicyClientOptions {
	anchor: PolicyAnchor;
	store: PolicyStore;
	fetchFile: FetchFile;
	install: (accepted: AcceptedPolicy, nowSeconds: () => number) => Promise<void>;
	logFloor?: () => Promise<number>;
	now?: () => number;
}

const rootVersionOf = (path: string) => /^(\d+)\.root\.json$/.exec(path)?.[1];

function versionIn(root: Uint8Array): number {
	return (JSON.parse(new TextDecoder().decode(root)) as { signed: { version: number } }).signed.version;
}

export class PolicyClient {
	readonly #options: PolicyClientOptions;
	#marks: Marks = { ...NO_MARKS };
	#roots: Record<string, Uint8Array> = {};
	#accepted: AcceptedPolicy | null = null;
	#replacedRoot: Uint8Array | null = null;
	#floor = 0;
	#resetRequired = false;
	#checkedAt = -Infinity;
	#refreshing: Promise<void> | null = null;

	constructor(options: PolicyClientOptions) {
		this.#options = options;
	}

	get domain(): string {
		return this.#options.anchor.domain;
	}

	get resetRequired(): boolean {
		return this.#resetRequired;
	}

	get accepted(): AcceptedPolicy | null {
		return this.#accepted;
	}

	readonly nowSeconds = (): number => Math.max(Math.floor(this.#clock() / 1000), this.#marks.signedAt, this.#floor);

	level(): PolicyLevel {
		if (this.#resetRequired || !this.#accepted) return 'missing';
		const signedAt = Math.max(this.#marks.signedAt, this.#accepted.state.marks.signedAt);
		return levelOf({ ...this.#accepted.state, marks: { ...this.#accepted.state.marks, signedAt } }, this.nowSeconds());
	}

	checkedWithin(ms: number): boolean {
		const age = this.#clock() - this.#checkedAt;
		return age >= 0 && age < ms;
	}

	async load(): Promise<void> {
		await this.#readFloor();
		const record = await this.#options.store.read().catch(() => null);
		if (!record) return;
		if (record.domain !== this.#options.anchor.domain) {
			this.#resetRequired = true;
			return;
		}
		this.#resetRequired = false;
		await this.#take(record);
	}

	refresh(): Promise<void> {
		this.#refreshing ??= this.#options.store
			.exclusive(() => this.#refresh())
			.finally(() => {
				this.#refreshing = null;
			});
		return this.#refreshing;
	}

	async reset(): Promise<void> {
		await this.#options.store.reset();
		this.#marks = { ...NO_MARKS };
		this.#roots = {};
		this.#accepted = null;
		this.#replacedRoot = null;
		this.#resetRequired = false;
		this.#checkedAt = -Infinity;
	}

	#clock(): number {
		return (this.#options.now ?? Date.now)();
	}

	async #readFloor(): Promise<void> {
		this.#floor = Math.max(this.#floor, (await this.#options.logFloor?.().catch(() => 0)) ?? 0);
	}

	async #take(record: PolicyRecord): Promise<void> {
		this.#roots = { ...record.roots };
		this.#marks = mergeMarks(this.#marks, record.marks);
		this.#replacedRoot = this.#olderThanBuild(record.accepted?.root);
		if (!record.accepted || !this.#isAhead(record.accepted.marks)) return;
		const replayed = await this.#replay(record.accepted).catch(() => null);
		if (!replayed || !this.#isCurrent(replayed) || !this.#isAhead(replayed.state.marks)) return;
		await this.#adopt(replayed);
	}

	#olderThanBuild(root: Uint8Array | undefined): Uint8Array | null {
		if (!root) return null;
		try {
			return versionIn(root) < versionIn(this.#options.anchor.root) ? root : null;
		} catch {
			return null;
		}
	}

	#isAhead(marks: Marks): boolean {
		const own = this.#accepted?.state.marks;
		return !own || marks.root > own.root || (marks.root === own.root && marks.timestamp > own.timestamp);
	}

	#isCurrent({ state }: AcceptedPolicy): boolean {
		const { policyVersion, policyHash } = this.#marks;
		if (state.marks.root < this.#marks.root && policyVersion === 0) return true;
		return state.marks.policyVersion === policyVersion && state.marks.policyHash === policyHash;
	}

	async #replay(chain: HeldChain): Promise<AcceptedPolicy> {
		const update = new PolicyUpdate(this.#options.anchor, null, null, signedAtOf(chain.timestamp));
		while (update.pending) {
			const { path } = update.pending;
			const version = rootVersionOf(path);
			if (version) {
				const root = Number(version) <= chain.rootVersion ? this.#roots[version] : undefined;
				await (root ? update.receive(path, root) : update.notFound(path));
			} else if (path === 'timestamp.json') await update.receive(path, chain.timestamp);
			else if (path.endsWith('.snapshot.json')) await update.receive(path, chain.snapshot);
			else if (path.endsWith('.targets.json')) await update.receive(path, chain.targets);
			else await update.receive(path, chain.document);
		}
		return update.result;
	}

	async #adopt(accepted: AcceptedPolicy): Promise<void> {
		await this.#options.install(accepted, this.nowSeconds);
		this.#accepted = accepted;
	}

	async #refresh(): Promise<void> {
		await this.load();
		if (this.#resetRequired) throw new PolicyFailure('policy_trust_reset_required', 'this build trusts another policy root');
		const { anchor } = this.#options;
		const verified = this.#accepted?.state.marks.root ?? 0;
		const known = Object.fromEntries(Object.entries(this.#roots).filter(([version]) => Number(version) <= verified));
		const { accepted, roots } = await this.#update(this.#roots).catch((e: unknown) => {
			const unchecked = Object.keys(this.#roots).length > Object.keys(known).length;
			if (!unchecked || (e instanceof PolicyFailure && e.code === 'policy_unavailable')) throw e;
			return this.#update(known);
		});
		const { state } = accepted;
		await this.#save({
			domain: anchor.domain,
			marks: state.marks,
			roots,
			accepted: {
				rootVersion: state.marks.root,
				root: state.root!,
				timestamp: state.timestamp!,
				snapshot: state.snapshot!,
				targets: state.targets!,
				document: state.document!,
				marks: state.marks
			}
		});
		await this.#adopt(accepted);
		this.#checkedAt = this.#clock();
	}

	async #update(stored: Record<string, Uint8Array>): Promise<{ accepted: AcceptedPolicy; roots: Record<string, Uint8Array> }> {
		const { anchor } = this.#options;
		const held = this.#accepted?.state ?? { ...emptyState(anchor.domain), root: this.#replacedRoot };
		const update = new PolicyUpdate(anchor, held, this.#marks, this.nowSeconds());
		const roots = { ...stored };
		try {
			while (update.pending) {
				const { path, maxBytes } = update.pending;
				const version = rootVersionOf(path);
				const body = (version && roots[version]) || (await this.#fetch(path, maxBytes));
				await (body ? update.receive(path, body) : update.notFound(path));
				if (body && version) roots[version] = body;
			}
		} catch (e) {
			await this.#keepRoots(update, roots);
			throw e;
		}
		return { accepted: update.result, roots };
	}

	async #fetch(path: string, maxBytes: number): Promise<Uint8Array | null> {
		try {
			return await this.#options.fetchFile(path, maxBytes);
		} catch (e) {
			throw new PolicyFailure('policy_unavailable', e instanceof Error ? e.message : path);
		}
	}

	async #keepRoots(update: PolicyUpdate, roots: Record<string, Uint8Array>): Promise<void> {
		const { marks } = update.held;
		if (marks.root <= this.#marks.root) return;
		await this.#save({ domain: this.#options.anchor.domain, marks, roots, accepted: null });
	}

	async #save(next: PolicyRecord): Promise<void> {
		this.#marks = mergeMarks(this.#marks, next.marks);
		this.#roots = next.roots;
		await this.#options.store.advance(next).catch((e: unknown) => {
			if (e instanceof PolicyFailure) throw e;
			console.warn('crypto policy: state was not stored', e);
		});
	}
}
