import { describe, expect, it } from 'vitest';
import { DirectoryVerificationError } from '../errors';
import { verifyCheckpoint } from './checkpoint-policy';
import { readLogProof } from './leaf-index';
import type { TlogPolicy } from './policy';
import { vrfVerify } from './vrf';
import { bytesFromBase64, utf8 } from './bytes';
import fixtures from './fixtures/tlog-fixtures.json';

interface FixtureCase {
	name: string;
	address: string;
	tlogProof: string;
	policy: TlogPolicy;
	expect: string;
}

const { nowUnix, cases } = fixtures as unknown as { nowUnix: number; cases: FixtureCase[] };
const LEAF_CODES = new Set(['tlog_vrf_invalid', 'tlog_inclusion_invalid']);

function run(c: FixtureCase, seconds = nowUnix) {
	return verifyCheckpoint(readLogProof(c.policy, c.tlogProof).checkpointNote, c.policy, seconds);
}

function failure(c: FixtureCase, seconds = nowUnix): DirectoryVerificationError {
	try {
		run(c, seconds);
	} catch (e) {
		expect(e).toBeInstanceOf(DirectoryVerificationError);
		return e as DirectoryVerificationError;
	}
	throw new Error(`${c.name} was accepted`);
}

function fixture(name: string): FixtureCase {
	const c = cases.find((c) => c.name === name);
	if (!c) throw new Error(`missing fixture ${name}`);
	return c;
}

describe('checkpoint fixtures', () => {
	for (const c of cases) {
		it(c.name, () => {
			if (c.expect === 'ok' || LEAF_CODES.has(c.expect)) {
				const details = run(c);
				expect(details.checkpoint.origin).toBe(c.policy.origin);
				expect(details.validWitnessCount).toBeGreaterThanOrEqual(c.policy.witnessThreshold);
			} else {
				expect(failure(c).code).toBe(c.expect);
			}
		});
	}
});

describe('VRF fixtures', () => {
	for (const c of cases.filter((c) => c.expect === 'ok' || c.expect === 'tlog_vrf_invalid')) {
		it(c.name, () => {
			const { extra } = readLogProof(c.policy, c.tlogProof);
			const beta = vrfVerify(bytesFromBase64(c.policy.vrfPublicKey), extra!, utf8(c.address));
			expect(beta === null).toBe(c.expect !== 'ok');
		});
	}
});

describe('checkpoint witness policy', () => {
	const witnessed = cases.find((c) => c.name === 'ok-witnessed')!;
	const [w1, w2] = witnessed.policy.witnessVerifierKeys!;

	const codeFor = (policy: TlogPolicy) => failure({ ...witnessed, policy }).code;

	it('accepts the two distinct witnesses that cosigned', () => {
		const details = run(
			{ ...witnessed, policy: { ...witnessed.policy, witnessVerifierKeys: [w1, w2] } });
		expect(details.validWitnessCount).toBe(2);
	});

	it('rejects a witness key listed twice', () => {
		expect(
			codeFor({ ...witnessed.policy, witnessVerifierKeys: [w1, w1], witnessThreshold: 2 })
		).toBe('tlog_policy_invalid');
	});

	it('rejects a threshold above the distinct witness keys', () => {
		expect(
			codeFor({ ...witnessed.policy, witnessVerifierKeys: [w1, w2], witnessThreshold: 3 })
		).toBe('tlog_policy_invalid');
	});

	it('rejects a log key configured as a witness', () => {
		expect(
			codeFor({
				...witnessed.policy,
				witnessVerifierKeys: [w1, witnessed.policy.logVerifierKey],
				witnessThreshold: 1
			})
		).toBe('tlog_policy_invalid');
	});

	it('rejects an unparseable witness key', () => {
		expect(
			codeFor({ ...witnessed.policy, witnessVerifierKeys: [w1, w2, 'garbage'], witnessThreshold: 2 })
		).toBe('tlog_policy_invalid');
	});
});

describe('checkpoint witness freshness', () => {
	const freshTimestamp = nowUnix - 60;
	const maxAge = fixture('ok-witnessed').policy.maxCosignatureAgeSeconds;

	it('counts only the fresh witnesses when a stale one is attached', () => {
		const details = run(fixture('ok-fresh-quorum-stale-extra'), nowUnix);
		expect(details.validWitnessCount).toBe(2);
		expect(details.newestCosignature).toBe(freshTimestamp);
	});

	it('counts only the fresh witnesses when a future-dated one is attached', () => {
		const details = run(fixture('ok-fresh-quorum-future-extra'), nowUnix);
		expect(details.validWitnessCount).toBe(2);
		expect(details.newestCosignature).toBe(freshTimestamp);
	});

	it('counts a future-dated witness once it falls inside the skew allowance', () => {
		const details = run(fixture('ok-fresh-quorum-future-extra'), nowUnix + 3600 - 300);
		expect(details.validWitnessCount).toBe(3);
	});

	it('reports the fresh count when too few witnesses are fresh', () => {
		const err = failure(fixture('stale-quorum-one-fresh'), nowUnix);
		expect(err.code).toBe('tlog_checkpoint_stale');
		expect(err.details.validWitnessCount).toBe(1);
		expect(err.details.witnessThreshold).toBe(2);
	});

	it('accepts a cosignature exactly at the maximum age', () => {
		const details = run(fixture('ok-witnessed'), freshTimestamp + maxAge);
		expect(details.validWitnessCount).toBe(2);
	});

	it('rejects a cosignature one second past the maximum age', () => {
		const err = failure(fixture('ok-witnessed'), freshTimestamp + maxAge + 1);
		expect(err.code).toBe('tlog_checkpoint_stale');
	});

	it('accepts a cosignature exactly at the forward skew allowance', () => {
		const details = run(fixture('ok-witnessed'), freshTimestamp - 300);
		expect(details.validWitnessCount).toBe(2);
	});

	it('rejects a cosignature one second beyond the forward skew allowance', () => {
		const err = failure(fixture('ok-witnessed'), freshTimestamp - 301);
		expect(err.code).toBe('tlog_checkpoint_stale');
	});
});

describe('checkpoint repeated signatures', () => {
	const newestFresh = nowUnix - 30;

	for (const name of [
		'witness-invalid-first',
		'witness-invalid-last',
		'witness-invalid-only-extra',
		'witness-invalid-below-threshold',
		'log-invalid-first',
		'log-invalid-last'
	]) {
		it(`rejects the checkpoint for ${name}`, () => {
			expect(failure(fixture(name)).code).toBe('tlog_checkpoint_unverified');
		});
	}

	it('ignores an invalid line from a witness that is not pinned', () => {
		const c = fixture('witness-invalid-only-extra');
		const details = run(
			{
				...c,
				policy: { ...c.policy, witnessVerifierKeys: c.policy.witnessVerifierKeys!.slice(0, 2) }
			});
		expect(details.validWitnessCount).toBe(2);
	});

	for (const name of [
		'ok-witness-repeated-fresh-newest-first',
		'ok-witness-repeated-fresh-newest-last',
		'ok-witness-repeated-stale-first',
		'ok-witness-repeated-stale-last',
		'ok-witness-repeated-future-first',
		'ok-witness-repeated-future-last'
	]) {
		it(`counts the witness once with its newest fresh timestamp for ${name}`, () => {
			const details = run(fixture(name));
			expect(details.validWitnessCount).toBe(2);
			expect(details.newestCosignature).toBe(newestFresh);
		});
	}

	it('does not let one witness signing twice meet a threshold of two', () => {
		const err = failure(fixture('witness-repeated-counts-once'));
		expect(err.code).toBe('tlog_witness_policy_unmet');
		expect(err.details.validWitnessCount).toBe(1);
	});

	it('does not let one witness signing twice meet a threshold of two when stale', () => {
		const err = failure(fixture('witness-repeated-stale-counts-once'));
		expect(err.code).toBe('tlog_checkpoint_stale');
		expect(err.details.validWitnessCount).toBe(1);
	});

	it('accepts a log key that signed twice', () => {
		const details = run(fixture('ok-log-repeated'));
		expect(details.validWitnessCount).toBe(0);
	});
});

