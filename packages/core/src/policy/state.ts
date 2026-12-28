export type PolicyErrorCode =
	| 'policy_malformed'
	| 'client_upgrade_required'
	| 'policy_signature_invalid'
	| 'policy_expired'
	| 'policy_rolled_back'
	| 'policy_conflict'
	| 'policy_mismatch'
	| 'policy_directory_unendorsed'
	| 'policy_log_unendorsed'
	| 'policy_clock_behind'
	| 'policy_trust_reset_required'
	| 'policy_sequence'
	| 'policy_unavailable';

export class PolicyFailure extends Error {
	constructor(
		readonly code: PolicyErrorCode,
		detail?: string
	) {
		super(detail ? `${code}: ${detail}` : code);
		this.name = 'PolicyFailure';
	}
}

export const malformed = (detail: string) => new PolicyFailure('policy_malformed', detail);

export const DAY_SECONDS = 86_400;
export const TIMESTAMP_LIFETIME_SECONDS = DAY_SECONDS;
export const SEND_GRACE_SECONDS = 7 * DAY_SECONDS;
export const REFRESH_EVERY_MS = 6 * 60 * 60_000;

export interface Marks {
	root: number;
	timestamp: number;
	snapshot: number;
	targets: number;
	policyVersion: number;
	policyHash: string;
	signedAt: number;
}

export interface PolicyState {
	domain: string;
	marks: Marks;
	root: Uint8Array | null;
	timestamp: Uint8Array | null;
	snapshot: Uint8Array | null;
	targets: Uint8Array | null;
	document: Uint8Array | null;
	freshUntil: number;
}

export type PolicyLevel = 'current' | 'keys_paused' | 'sends_paused' | 'missing';

export const NO_MARKS: Readonly<Marks> = Object.freeze({
	root: 0,
	timestamp: 0,
	snapshot: 0,
	targets: 0,
	policyVersion: 0,
	policyHash: '',
	signedAt: 0
});

export function emptyState(domain: string): PolicyState {
	return { domain, marks: { ...NO_MARKS }, root: null, timestamp: null, snapshot: null, targets: null, document: null, freshUntil: 0 };
}

export function levelOf(state: Pick<PolicyState, 'document' | 'marks' | 'freshUntil'> | null, nowSeconds: number): PolicyLevel {
	if (!state?.document) return 'missing';
	if (nowSeconds >= state.marks.signedAt + SEND_GRACE_SECONDS) return 'sends_paused';
	return nowSeconds >= state.freshUntil ? 'keys_paused' : 'current';
}

export const keyChangesAllowed = (level: PolicyLevel) => level === 'current';
export const sendsAllowed = (level: PolicyLevel) => level === 'current' || level === 'keys_paused';

export function mergeMarks(held: Marks, other: Marks): Marks {
	const signedAt = Math.max(held.signedAt, other.signedAt);
	if (other.root > held.root) return { ...other, signedAt };
	if (other.root < held.root) return { ...held, signedAt };
	const policy = other.policyVersion > held.policyVersion ? other : held;
	return {
		root: held.root,
		timestamp: Math.max(held.timestamp, other.timestamp),
		snapshot: Math.max(held.snapshot, other.snapshot),
		targets: Math.max(held.targets, other.targets),
		policyVersion: policy.policyVersion,
		policyHash: policy.policyHash,
		signedAt
	};
}

export function requireAtLeast(marks: Marks, floor: Marks): void {
	for (const role of ['root', 'timestamp', 'snapshot', 'targets', 'policyVersion'] as const) {
		if (marks[role] < floor[role]) throw new PolicyFailure('policy_rolled_back', `${role} ${marks[role]} is below ${floor[role]}`);
	}
	if (marks.policyVersion === floor.policyVersion && marks.policyHash !== floor.policyHash) {
		throw new PolicyFailure('policy_conflict', 'two documents share one policy version');
	}
}
