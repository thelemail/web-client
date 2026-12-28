import { sha256 } from '@noble/hashes/sha2.js';

export const HASH_SIZE = 32;

export class ByteLog {
	#buffer = new Uint8Array(0);
	length = 0;

	push(bytes: Uint8Array): void {
		const needed = this.length + bytes.length;
		if (needed > this.#buffer.length) {
			const grown = new Uint8Array(Math.max(needed, this.#buffer.length * 2, 8192));
			grown.set(this.#buffer.subarray(0, this.length));
			this.#buffer = grown;
		}
		this.#buffer.set(bytes, this.length);
		this.length = needed;
	}

	truncate(length: number): void {
		this.length = length;
	}

	view(from: number, to: number): Uint8Array {
		return this.#buffer.subarray(from, to);
	}
}

export class MerkleTree {
	#levels: ByteLog[] = [new ByteLog()];
	#pair = new Uint8Array(1 + 2 * HASH_SIZE).fill(1, 0, 1);

	get size(): number {
		return this.#levels[0].length / HASH_SIZE;
	}

	append(entry: Uint8Array): void {
		const input = new Uint8Array(1 + entry.length);
		input.set(entry, 1);
		let hash: Uint8Array = sha256(input);
		let index = this.size;
		this.#levels[0].push(hash);
		for (let level = 0; index % 2 === 1; level++) {
			hash = this.#node(this.#at(level, index - 1), hash);
			this.#levels[level + 1] ??= new ByteLog();
			this.#levels[level + 1].push(hash);
			index = (index - 1) / 2;
		}
	}

	truncate(size: number): void {
		this.#levels.forEach((level, i) => level.truncate(Math.floor(size / 2 ** i) * HASH_SIZE));
	}

	root(size: number): Uint8Array {
		if (size < 1 || size > this.size) throw new Error(`no root for tree size ${size}`);
		let root: Uint8Array | null = null;
		let rest = size;
		for (let level = 0; rest > 0; level++) {
			if (rest % 2 === 1) {
				const peak = this.#at(level, rest - 1);
				root = root ? this.#node(peak, root) : peak.slice();
			}
			rest = Math.floor(rest / 2);
		}
		return root!;
	}

	#at(level: number, index: number): Uint8Array {
		return this.#levels[level].view(index * HASH_SIZE, (index + 1) * HASH_SIZE);
	}

	#node(left: Uint8Array, right: Uint8Array): Uint8Array {
		this.#pair.set(left, 1);
		this.#pair.set(right, 1 + HASH_SIZE);
		return sha256(this.#pair);
	}
}
