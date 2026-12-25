import { bytesEqual } from './encoding';
import { fail } from './errors';
import { headHash, parseHeadV2 } from './head';

export interface HeadMark {
	accountId: string;
	stateRevision: number;
	headHash: Uint8Array;
	authEpoch: number;
	sessionEpoch: number;
	recoveryEpoch: number;
	amkEpoch: number;
	keyEpoch: number;
	cryptoGeneration: number;
	historyEventCount: number;
	authorityEpoch: number;
	authorityKeyId: string;
	products: { product: string; productKeyEpoch: number }[];
	authorityKey?: Uint8Array;
}

export interface HeadCandidate {
	mark: HeadMark;
	previousHeadHash: Uint8Array | null;
}

const COUNTERS = ['authEpoch', 'sessionEpoch', 'recoveryEpoch', 'amkEpoch', 'keyEpoch', 'cryptoGeneration', 'historyEventCount', 'authorityEpoch'] as const;

export async function headCandidate(raw: Uint8Array, authorityKey?: Uint8Array): Promise<HeadCandidate> {
	const h = parseHeadV2(raw);
	return {
		mark: {
			accountId: h.accountId,
			stateRevision: h.stateRevision,
			headHash: await headHash(raw),
			authEpoch: h.authEpoch,
			sessionEpoch: h.observedSessionEpoch,
			recoveryEpoch: h.recoveryEpoch,
			amkEpoch: h.amkEpoch,
			keyEpoch: h.keyEpoch,
			cryptoGeneration: h.cryptoGeneration,
			historyEventCount: h.historyEventCount,
			authorityEpoch: h.authorityEpoch,
			authorityKeyId: h.authorityKeyId,
			products: h.productDescriptors.map((d) => ({ product: d.product, productKeyEpoch: d.productKeyEpoch })),
			...(authorityKey ? { authorityKey: authorityKey.slice() } : {})
		},
		previousHeadHash: h.previousHeadHash
	};
}

function checkMark(m: HeadMark): void {
	if (!(m.headHash instanceof Uint8Array) || m.headHash.length !== 32) fail('malformed', 'accepted head hash');
	for (const n of [m.stateRevision, ...COUNTERS.map((c) => m[c])]) {
		if (!Number.isSafeInteger(n) || n < 0) fail('malformed', 'accepted head counter');
	}
}

export function checkHeadMark(accepted: HeadMark, next: HeadCandidate): void {
	checkMark(accepted);
	const { mark, previousHeadHash } = next;
	if (mark.accountId !== accepted.accountId) fail('context', 'head belongs to another account');
	if (mark.stateRevision < accepted.stateRevision) fail('rollback', 'head is older than the accepted head');
	if (mark.stateRevision === accepted.stateRevision) {
		if (!bytesEqual(mark.headHash, accepted.headHash)) fail('fork', 'head differs from the accepted head');
		return;
	}
	if (mark.stateRevision === accepted.stateRevision + 1 && !(previousHeadHash && bytesEqual(previousHeadHash, accepted.headHash))) {
		fail('fork', 'head does not continue the accepted head');
	}
	for (const c of COUNTERS) {
		if (mark[c] < accepted[c]) fail('rollback', c);
	}
	for (const p of accepted.products) {
		const have = mark.products.find((x) => x.product === p.product);
		if (!have || have.productKeyEpoch < p.productKeyEpoch) fail('rollback', `${p.product} key epoch`);
	}
	if ((mark.authorityEpoch === accepted.authorityEpoch) !== (mark.authorityKeyId === accepted.authorityKeyId)) {
		fail('authority', 'authority changed without a new epoch');
	}
}
