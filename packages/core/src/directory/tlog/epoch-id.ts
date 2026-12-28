import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8 } from './bytes';
import type { TlogPolicy } from './policy';

const LEAF_FORMAT = 'thelemail-leaf/vrf-r255-beta64-sha256-record32/v1';

export function framed(...parts: Uint8Array[]): Uint8Array {
	return sha256(
		concatBytes(
			...parts.flatMap((part) => {
				const length = new Uint8Array(4);
				new DataView(length.buffer).setUint32(0, part.length);
				return [length, part];
			})
		)
	);
}

export function epochId(policy: TlogPolicy): string {
	return bytesToHex(framed(...[policy.origin, policy.logVerifierKey, policy.vrfPublicKey, LEAF_FORMAT].map(utf8)));
}
