import { describe, expect, it } from 'vitest';
import type { SignatureVerdict } from '$core/keystore/protocol';
import { PQ_SIGNING_GRACE_MS, requirePostQuantum } from './pqSignature';

const SINCE = Date.parse('2026-11-20T10:00:00Z');

function classical(signedAtMillis: number): SignatureVerdict {
	return { state: 'valid', keyFingerprintHex: 'aa', signedAtMillis, postQuantum: false };
}

describe('requirePostQuantum', () => {
	it('keeps a classical signature received before the switch', () => {
		const v = classical(SINCE - 3_600_000);
		expect(requirePostQuantum(v, SINCE, SINCE - 3_600_000)).toBe(v);
	});

	it('keeps a classical signature received within the grace', () => {
		const v = classical(SINCE);
		expect(requirePostQuantum(v, SINCE, SINCE + PQ_SIGNING_GRACE_MS - 1)?.state).toBe('valid');
	});

	it('refuses a back-dated classical signature received after the switch', () => {
		const v = classical(SINCE - 86_400_000);
		expect(requirePostQuantum(v, SINCE, SINCE + 3_600_000)).toEqual({
			state: 'invalid',
			reason: 'pq_signature_missing',
			keyFingerprintHex: 'aa',
			signedAtMillis: SINCE - 86_400_000
		});
	});

	it('refuses a classical signature when the receipt time is unknown', () => {
		expect(requirePostQuantum(classical(SINCE - 86_400_000), SINCE, undefined)?.reason).toBe('pq_signature_missing');
		expect(requirePostQuantum(classical(SINCE - 86_400_000), SINCE, Number.NaN)?.reason).toBe('pq_signature_missing');
	});

	it('leaves a post-quantum signature alone whenever it arrived', () => {
		const v: SignatureVerdict = { ...classical(SINCE), postQuantum: true };
		expect(requirePostQuantum(v, SINCE, undefined)).toBe(v);
	});

	it('changes nothing when the sender has no post-quantum key yet', () => {
		const v = classical(SINCE);
		expect(requirePostQuantum(v, undefined, undefined)).toBe(v);
	});
});
