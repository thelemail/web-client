import type { SignatureVerdict } from '$core/keystore/protocol';

export const PQ_SIGNING_GRACE_MS = 5 * 60_000;

export function requirePostQuantum(
	verdict: SignatureVerdict | undefined,
	sinceMillis: number | undefined
): SignatureVerdict | undefined {
	if (!verdict || sinceMillis === undefined || verdict.state !== 'valid' || verdict.postQuantum) return verdict;
	if (verdict.signedAtMillis !== undefined && verdict.signedAtMillis < sinceMillis + PQ_SIGNING_GRACE_MS) return verdict;
	return {
		state: 'invalid',
		reason: 'pq_signature_missing',
		keyFingerprintHex: verdict.keyFingerprintHex,
		signedAtMillis: verdict.signedAtMillis
	};
}
