/// <reference path="./tuf/virtual.d.ts" />

import { sha256 } from '@noble/hashes/sha2.js';
import {
	BadVersionError,
	Buffer,
	EqualVersionError,
	ExpiredMetadataError,
	LengthOrHashMismatchError,
	publicKeyId,
	TrustedMetadataStore,
	UnsignedMetadataError
} from 'virtual:tuf-metadata';
import { bytesFromBase64, bytesToHex } from '../directory/tlog/bytes';
import { linkEpochs, type LogEpoch } from '../directory/tlog/epochs';
import type { TlogPolicy } from '../directory/tlog/policy';
import { parseJson } from '../keystore/productkeys/canonical';
import { acceptDirectory, type DirectorySigners } from './directory';
import { MAX_DOCUMENT_BYTES, parseDocument, type PolicyDocument } from './document';
import {
	emptyState,
	malformed,
	mergeMarks,
	NO_MARKS,
	PolicyFailure,
	requireAtLeast,
	TIMESTAMP_LIFETIME_SECONDS,
	type Marks,
	type PolicyState
} from './state';

const TARGET_PATH = 'policy/v1.json';
const MAX_CLOCK_SKEW_SECONDS = 5 * 60;
const MAX_ROOT_BYTES = 64 << 10;
const MAX_TIMESTAMP_BYTES = 16 << 10;
const MAX_SNAPSHOT_BYTES = 64 << 10;
const MAX_TARGETS_BYTES = 256 << 10;
const MAX_ROOT_UPDATES = 64;

type Root = TrustedMetadataStore['root'];
type RoleName = 'timestamp' | 'snapshot' | 'targets';
type Step = 'root' | 'timestamp' | 'snapshot' | 'targets' | 'document' | 'done' | 'failed';

export interface PolicyAnchor {
	domain: string;
	root: Uint8Array;
	minPolicyVersion: number;
	directoryKey: string;
	log: TlogPolicy;
}

export interface FileRequest {
	path: string;
	maxBytes: number;
	optional: boolean;
}

export interface AcceptedPolicy {
	state: PolicyState;
	document: PolicyDocument;
	directory: DirectorySigners;
	log: LogEpoch[];
}

const secondsOf = (expires: string) => Math.floor(Date.parse(expires) / 1000);

function classify(e: unknown): PolicyFailure {
	if (e instanceof PolicyFailure) return e;
	const detail = e instanceof Error ? e.message : String(e);
	if (e instanceof ExpiredMetadataError) return new PolicyFailure('policy_expired', detail);
	if (e instanceof BadVersionError) return new PolicyFailure('policy_rolled_back', detail);
	if (e instanceof UnsignedMetadataError) return new PolicyFailure('policy_signature_invalid', detail);
	if (e instanceof LengthOrHashMismatchError) return new PolicyFailure('policy_mismatch', detail);
	return malformed(detail);
}

function requireDistinctKeys(root: Root): void {
	for (const [name, role] of Object.entries(root.signed.roles)) {
		const keys = role.keyIDs.flatMap((id) => {
			const value = root.signed.keys[id]?.keyVal.public;
			return value ? [publicKeyId(value)] : [];
		});
		if (new Set(keys).size !== keys.length) throw malformed(`${name} lists one key twice`);
	}
}

function openRoot(raw: Uint8Array): TrustedMetadataStore {
	checkJson(raw);
	const store = new TrustedMetadataStore(Buffer.from(raw));
	requireDistinctKeys(store.root);
	return store;
}

function checkJson(raw: Uint8Array): Record<string, unknown> {
	const parsed = parseJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw));
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw malformed('not an object');
	return parsed;
}

function keysChanged(before: Root, after: Root, role: RoleName): boolean {
	const ids = (root: Root) => root.signed.roles[role].keyIDs.toSorted().join();
	return ids(before) !== ids(after);
}

export class PolicyUpdate {
	readonly #anchor: PolicyAnchor;
	readonly #nowSeconds: number;
	readonly #held: PolicyState;
	readonly #next: PolicyState;
	readonly #store: TrustedMetadataStore;
	readonly #roots: Uint8Array[] = [];
	#step: Step = 'root';
	#request: FileRequest | null = null;
	#target: { length: number; sha256: string } | null = null;
	#accepted: Omit<AcceptedPolicy, 'state'> | null = null;

	constructor(anchor: PolicyAnchor, held: PolicyState | null, marks: Marks | null, nowSeconds: number) {
		if (held && held.domain !== anchor.domain) {
			throw new PolicyFailure('policy_trust_reset_required', 'this build trusts another policy root');
		}
		this.#anchor = anchor;
		this.#held = { ...(held ?? emptyState(anchor.domain)) };
		this.#held.marks = mergeMarks(this.#held.marks, marks ?? NO_MARKS);
		this.#nowSeconds = Math.max(nowSeconds, this.#held.marks.signedAt);
		try {
			this.#held.root = this.#startingRoot();
			this.#store = openRoot(this.#held.root);
		} catch (e) {
			throw classify(e);
		}
		(this.#store as unknown as { referenceTime: Date }).referenceTime = new Date(this.#nowSeconds * 1000);
		this.#next = emptyState(anchor.domain);
		this.#askRoot();
	}

	get pending(): FileRequest | null {
		return this.#request;
	}

	get held(): PolicyState {
		return { ...this.#held };
	}

	get newRoots(): readonly Uint8Array[] {
		return this.#roots;
	}

	get result(): AcceptedPolicy {
		if (this.#step !== 'done' || !this.#accepted) throw new PolicyFailure('policy_sequence', 'the update is not complete');
		return { state: { ...this.#next }, ...this.#accepted };
	}

	async receive(path: string, body: Uint8Array): Promise<void> {
		await this.#settle(async () => {
			if (this.#request?.path !== path) throw new PolicyFailure('policy_sequence', path);
			if (body.length > this.#request.maxBytes) throw malformed(`${path} is too large`);
			checkJson(body);
			switch (this.#step) {
				case 'root':
					return this.#takeRoot(body);
				case 'timestamp':
					return this.#takeTimestamp(body);
				case 'snapshot':
					this.#store.updateSnapshot(Buffer.from(body), false);
					return this.#takenSnapshot(body);
				case 'targets':
					this.#store.updateDelegatedTargets(Buffer.from(body), 'targets', 'root');
					return this.#takenTargets(body);
				case 'document':
					return this.#takeDocument(body);
			}
		});
	}

	async notFound(path: string): Promise<void> {
		await this.#settle(async () => {
			if (this.#request?.path !== path || !this.#request.optional) throw new PolicyFailure('policy_unavailable', path);
			this.#rootsDone();
		});
	}

	async #settle(step: () => Promise<void>): Promise<void> {
		try {
			await step();
		} catch (e) {
			this.#step = 'failed';
			this.#request = null;
			throw classify(e);
		}
	}

	#ask(step: Step, path: string, maxBytes: number): void {
		this.#step = step;
		this.#request = { path, maxBytes, optional: step === 'root' };
	}

	#askRoot(): void {
		this.#ask('root', `${this.#store.root.signed.version + 1}.root.json`, MAX_ROOT_BYTES);
	}

	#startingRoot(): Uint8Array {
		const embedded = openRoot(this.#anchor.root).root;
		if (!this.#held.root) return this.#anchor.root;
		let held: Root;
		try {
			held = openRoot(this.#held.root).root;
		} catch {
			return this.#anchor.root;
		}
		if (held.signed.version >= embedded.signed.version) return this.#held.root;
		if (embedded.signed.version > this.#held.marks.root) {
			this.#held.marks.root = embedded.signed.version;
			this.#recover(held, embedded);
		}
		return this.#anchor.root;
	}

	#takeRoot(body: Uint8Array): void {
		if (this.#roots.length >= MAX_ROOT_UPDATES) throw new PolicyFailure('policy_unavailable', 'too many root versions in one update');
		const before = this.#store.root;
		const after = this.#store.updateRoot(Buffer.from(body));
		requireDistinctKeys(after);
		this.#roots.push(body);
		this.#held.root = body;
		if (after.signed.version > this.#held.marks.root) {
			this.#held.marks.root = after.signed.version;
			this.#recover(before, after);
		}
		this.#askRoot();
	}

	#recover(before: Root, after: Root): void {
		const timestamp = keysChanged(before, after, 'timestamp');
		const snapshot = keysChanged(before, after, 'snapshot');
		const targets = keysChanged(before, after, 'targets');
		const { marks } = this.#held;
		if (timestamp || snapshot || targets) {
			this.#held.timestamp = null;
			this.#held.snapshot = null;
			marks.snapshot = 0;
		}
		if (timestamp || snapshot) marks.timestamp = 0;
		if (targets) {
			this.#held.targets = null;
			marks.targets = 0;
			marks.policyVersion = 0;
			marks.policyHash = '';
		}
	}

	#rootsDone(): void {
		const root = this.#store.root.signed;
		if (root.version < this.#held.marks.root) {
			throw new PolicyFailure('policy_rolled_back', `root version ${root.version} is below ${this.#held.marks.root}`);
		}
		if (!root.consistentSnapshot) throw malformed('root does not use consistent snapshots');
		if (this.#nowSeconds >= secondsOf(root.expires)) throw new PolicyFailure('policy_expired', 'root');
		this.#next.root = this.#held.root;
		this.#next.marks.root = root.version;
		if (this.#held.timestamp) this.#tryHeld(() => this.#store.updateTimestamp(Buffer.from(this.#held.timestamp!)));
		this.#ask('timestamp', 'timestamp.json', MAX_TIMESTAMP_BYTES);
	}

	#tryHeld(load: () => unknown): boolean {
		try {
			load();
			return true;
		} catch {
			return false;
		}
	}

	#namesSnapshot(body: Uint8Array): boolean {
		const { signed } = checkJson(body) as { signed?: { meta?: Record<string, unknown> } };
		return !!signed?.meta?.['snapshot.json'];
	}

	async #takeTimestamp(body: Uint8Array): Promise<void> {
		let accepted = body;
		try {
			this.#store.updateTimestamp(Buffer.from(body));
		} catch (e) {
			if (!(e instanceof EqualVersionError) || !this.#held.timestamp) throw e;
			accepted = this.#held.timestamp;
		}
		const timestamp = this.#store.timestamp!.signed;
		const expires = secondsOf(timestamp.expires);
		if (this.#nowSeconds >= expires) throw new PolicyFailure('policy_expired', 'timestamp');
		if (!this.#namesSnapshot(accepted)) throw malformed('timestamp names no snapshot');
		const signedAt = expires - TIMESTAMP_LIFETIME_SECONDS;
		if (signedAt > this.#nowSeconds + MAX_CLOCK_SKEW_SECONDS) {
			throw new PolicyFailure('policy_clock_behind', 'timestamp was signed in the future');
		}
		this.#next.timestamp = accepted;
		this.#next.marks.timestamp = timestamp.version;
		this.#next.marks.signedAt = Math.max(signedAt, this.#held.marks.signedAt);
		const { snapshot } = this.#held;
		if (snapshot && this.#tryHeld(() => this.#store.updateSnapshot(Buffer.from(snapshot), true))) return this.#takenSnapshot(snapshot);
		this.#ask('snapshot', `${timestamp.snapshotMeta.version}.snapshot.json`, MAX_SNAPSHOT_BYTES);
	}

	async #takenSnapshot(body: Uint8Array): Promise<void> {
		const snapshot = this.#store.snapshot!.signed;
		const meta = snapshot.meta['targets.json'];
		if (!meta) throw malformed('snapshot names no targets');
		this.#next.snapshot = body;
		this.#next.marks.snapshot = snapshot.version;
		const { targets } = this.#held;
		if (targets && this.#tryHeld(() => this.#store.updateDelegatedTargets(Buffer.from(targets), 'targets', 'root'))) {
			return this.#takenTargets(targets);
		}
		this.#ask('targets', `${meta.version}.targets.json`, MAX_TARGETS_BYTES);
	}

	async #takenTargets(body: Uint8Array): Promise<void> {
		const targets = this.#store.targets!.signed;
		this.#next.targets = body;
		this.#next.marks.targets = targets.version;
		const target = targets.targets[TARGET_PATH];
		if (!target) throw malformed(`targets does not list ${TARGET_PATH}`);
		if (!/^[0-9a-f]{64}$/.test(target.hashes.sha256 ?? '')) throw malformed('policy target has no SHA-256');
		this.#target = { length: target.length, sha256: target.hashes.sha256 };
		const { document } = this.#held;
		if (document && this.#isTarget(document)) return this.#takeDocument(document);
		this.#ask('document', `policy/${this.#target.sha256}.v1.json`, MAX_DOCUMENT_BYTES);
	}

	#isTarget(body: Uint8Array): boolean {
		return body.length === this.#target!.length && bytesToHex(sha256(body)) === this.#target!.sha256;
	}

	async #takeDocument(body: Uint8Array): Promise<void> {
		if (!this.#isTarget(body)) throw new PolicyFailure('policy_mismatch', 'policy document');
		const document = parseDocument(body);
		const accepted = await acceptDocument(document, this.#anchor);
		const { marks } = this.#next;
		marks.policyVersion = document.policyVersion;
		marks.policyHash = this.#target!.sha256;
		requireAtLeast(marks, this.#held.marks);
		if (document.policyVersion < this.#anchor.minPolicyVersion) throw new PolicyFailure('policy_rolled_back', 'policy is older than this build');
		this.#next.document = body;
		this.#next.freshUntil = Math.min(
			...[this.#store.root, this.#store.timestamp!, this.#store.snapshot!, this.#store.targets!].map((m) => secondsOf(m.signed.expires))
		);
		this.#accepted = { document, ...accepted };
		this.#step = 'done';
		this.#request = null;
	}
}

export async function acceptDocument(document: PolicyDocument, anchor: PolicyAnchor): Promise<Pick<AcceptedPolicy, 'directory' | 'log'>> {
	const directory = await acceptDirectory(document.directory, anchor.directoryKey);
	try {
		return { directory, log: linkEpochs(document.log, anchor.log) };
	} catch (e) {
		throw new PolicyFailure('policy_log_unendorsed', e instanceof Error ? e.message : 'log epochs');
	}
}

export function signedAtOf(timestamp: Uint8Array): number {
	const { signed } = checkJson(timestamp) as { signed?: { expires?: unknown } };
	return typeof signed?.expires === 'string' ? secondsOf(signed.expires) - TIMESTAMP_LIFETIME_SECONDS : NaN;
}

export function decodeAnchor(raw: { domain: string; root: string; minPolicyVersion: number }, directoryKey: string, log: TlogPolicy): PolicyAnchor {
	return { domain: raw.domain, root: bytesFromBase64(raw.root), minPolicyVersion: raw.minPolicyVersion, directoryKey, log };
}
