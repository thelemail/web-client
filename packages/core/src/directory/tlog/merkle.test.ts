import { sha256 } from '@noble/hashes/sha2.js';
import { describe, expect, it } from 'vitest';
import { concatBytes, utf8 } from './bytes';
import { MerkleTree } from './merkle';

function node(left: Uint8Array, right: Uint8Array): Uint8Array {
	return sha256(concatBytes(new Uint8Array([0x01]), left, right));
}

function largestPowerOfTwoBelow(n: number): number {
	let k = 1;
	while (k * 2 < n) k *= 2;
	return k;
}

function mth(leaves: Uint8Array[]): Uint8Array {
	if (leaves.length === 1) return leaves[0];
	const k = largestPowerOfTwoBelow(leaves.length);
	return node(mth(leaves.slice(0, k)), mth(leaves.slice(k)));
}

const entries = Array.from({ length: 70 }, (_, i) => utf8(`leaf-${i}`));
const hashes = entries.map((entry) => sha256(concatBytes(new Uint8Array([0x00]), entry)));

describe('MerkleTree', () => {
	it('gives the RFC 6962 root of every prefix', () => {
		const tree = new MerkleTree();
		for (const entry of entries) tree.append(entry);
		for (let n = 1; n <= entries.length; n++) expect(tree.root(n), `${n}`).toEqual(mth(hashes.slice(0, n)));
	});

	it('grows from any truncated size to the same root', () => {
		for (let cut = 0; cut <= 40; cut++) {
			const tree = new MerkleTree();
			for (const entry of entries.slice(0, 40)) tree.append(entry);
			tree.truncate(cut);
			expect(tree.size).toBe(cut);
			for (const entry of entries.slice(cut)) tree.append(entry);
			expect(tree.root(70), `${cut}`).toEqual(mth(hashes));
		}
	});

	it('has no root outside its size', () => {
		const tree = new MerkleTree();
		expect(() => tree.root(0)).toThrow();
		expect(() => tree.root(1)).toThrow();
	});
});
