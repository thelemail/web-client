// @vitest-environment node
import { sha256 } from '@noble/hashes/sha2.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('$core/directory/signing-key', () => ({ DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX: '', DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED: '' }));

import raw from '$core/interop/vectors/recovery-kit-v2.json?raw';
import { prepareDirectorySigners, trustPinnedDirectorySigner } from '$core/directory/signers';
import { includes } from '$core/directory/tlog/archived';
import { concatBytes } from '$core/directory/tlog/bytes';
import type { TlogPolicy } from '$core/directory/tlog/policy';
import { b64decode } from '$core/keystore/productkeys/encoding';
import { checkKitEvidence, type EvidenceStatus } from './evidence';

const file = JSON.parse(raw) as {
	directorySigningKey: string;
	policy: TlogPolicy;
	evidence: {
		name: string;
		accountId: string;
		headHash: string;
		capturedAt: string;
		evidence: { record: string; signature: string; inclusionProof: string } | null;
		expect: EvidenceStatus;
	}[];
};

describe('log evidence in a recovery kit', () => {
	beforeAll(async () => {
		(await prepareDirectorySigners([file.directorySigningKey], []))();
	});
	afterAll(trustPinnedDirectorySigner);

	for (const c of file.evidence) {
		it(c.name, async () => {
			const evidence = c.evidence && { ...c.evidence, record: b64decode(c.evidence.record), signature: b64decode(c.evidence.signature) };
			expect(await checkKitEvidence({ accountId: c.accountId, headHash: b64decode(c.headHash), capturedAt: c.capturedAt, evidence }, file.policy)).toBe(c.expect);
		});
	}
});

describe('inclusion proofs', () => {
	const leaves = Array.from({ length: 13 }, (_, i) => new Uint8Array([i]));
	const leafHash = (l: Uint8Array) => sha256(concatBytes(new Uint8Array([0]), l));
	const node = (a: Uint8Array, b: Uint8Array) => sha256(concatBytes(new Uint8Array([1]), a, b));
	const split = (n: number) => 2 ** Math.floor(Math.log2(n - 1));
	const root = (ls: Uint8Array[]): Uint8Array => (ls.length === 1 ? leafHash(ls[0]) : node(root(ls.slice(0, split(ls.length))), root(ls.slice(split(ls.length)))));
	const path = (ls: Uint8Array[], i: number): Uint8Array[] => {
		if (ls.length === 1) return [];
		const k = split(ls.length);
		return i < k ? [...path(ls.slice(0, k), i), root(ls.slice(k))] : [...path(ls.slice(k), i - k), root(ls.slice(0, k))];
	};

	it('hold for every leaf of every tree size and for nothing else', () => {
		for (let n = 1; n <= leaves.length; n++) {
			const tree = leaves.slice(0, n);
			for (let i = 0; i < n; i++) {
				const proof = path(tree, i);
				expect(includes(leaves[i], i, n, proof, root(tree))).toBe(true);
				expect(includes(new Uint8Array([99]), i, n, proof, root(tree))).toBe(false);
				expect(includes(leaves[i], i, n, [...proof, leaves[0]], root(tree))).toBe(false);
				if (n > 1) expect(includes(leaves[i], (i + 1) % n, n, proof, root(tree))).toBe(false);
			}
			expect(includes(leaves[0], n, n, [], root(tree))).toBe(false);
		}
	});
});
