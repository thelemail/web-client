// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import * as openpgp from 'openpgp';

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({
	Api: class {
		static init() {}
	}
}));
vi.mock('@protontech/crypto/srp', () => ({}));
vi.mock('$core/keystore/idb', () => ({
	getVault: async () => null,
	getAllVaults: async () => [],
	putVault: async () => undefined,
	deleteVault: async () => undefined,
	clearAllVaults: async () => undefined,
	getAllAccountSlots: async () => [],
	putAccountSlot: async () => undefined,
	deleteAccountSlot: async () => undefined,
	clearAllAccountSlots: async () => undefined
}));
import vectors from '../interop/vectors/pq-signature-policy.json';
import { open } from '$core/keystore/pgp/profileAdapter';
import { verdictFor } from '$core/keystore/worker/content-ops';
import { PQ_SIGNING_GRACE_MS, requirePostQuantum } from './pqSignature';

function bytes(b64: string): Uint8Array {
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const privateKeys = new Map(vectors.keys.map((k) => [k.name, openpgp.readPrivateKey({ armoredKey: k.privateKeyArmored })]));
const publicKeys = new Map(vectors.keys.map((k) => [k.name, openpgp.readKey({ armoredKey: k.publicKeyArmored })]));

describe('post-quantum signature policy agrees with trust', () => {
	it('uses the same grace as trust', () => {
		expect(vectors.schema).toBe('thelemail-vectors/pq-signature-policy/v1');
		expect(PQ_SIGNING_GRACE_MS).toBe(vectors.graceMs);
	});

	for (const c of vectors.cases as ((typeof vectors.cases)[number] & { receivedAtMs?: number })[]) {
		it.skipIf(c.receivedAtMs === undefined)(`${c.id} -> ${c.expect.state}${c.expect.reason ? ` (${c.expect.reason})` : ''}`, async () => {
			const verificationKeys = (await Promise.all(c.senders.map((s) => publicKeys.get(s)!))) as openpgp.PublicKey[];
			const out = await open({
				scope: 'storage',
				message: bytes(c.message),
				decryptionKeys: await privateKeys.get(c.key)!,
				verificationKeys,
				format: 'binary'
			});
			const verdict = requirePostQuantum(
				await verdictFor(out.signatures, verificationKeys),
				c.postQuantumSinceMs || undefined,
				c.receivedAtMs
			);
			expect({ state: verdict?.state, reason: verdict?.reason, postQuantum: verdict?.postQuantum === true }).toEqual({
				state: c.expect.state,
				reason: c.expect.reason,
				postQuantum: c.expect.postQuantum
			});
		});
	}
});
