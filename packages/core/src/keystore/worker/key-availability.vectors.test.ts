// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import raw from '../../interop/vectors/key-availability.json?raw';
import type { AccountKeyPrivateState } from '../protocol';
import { validKeyList } from './account-key-ops';

interface VectorKey {
	keyVersion: number;
	keyFingerprint: string;
	privateState?: AccountKeyPrivateState;
	hasPrivateKey: boolean;
	isCurrent: boolean;
	currentVersion: number;
}

interface VectorCase {
	name: string;
	keys: VectorKey[];
	valid: boolean;
	held?: number[];
	released?: number[];
}

vi.mock('@protontech/crypto', () => ({ CryptoProxy: { setEndpoint() {} } }));
vi.mock('@protontech/crypto/proxy/endpoint/api.ts', () => ({ Api: class {} }));

const file = JSON.parse(raw) as { schema: string; cases: VectorCase[] };

describe('key availability vectors', () => {
	it('carries the expected schema', () => {
		expect(file.schema).toBe('thelemail-vectors/key-availability/v1');
		expect(file.cases.length).toBeGreaterThan(0);
	});

	for (const c of file.cases) {
		it(c.name, () => {
			const listed = validKeyList({
				accountId: 'unused',
				currentVersion: c.keys[0]?.currentVersion ?? 0,
				keys: c.keys.map((k) => ({
					keyVersion: k.keyVersion,
					fingerprintHex: k.keyFingerprint,
					encryptedPrivateKeyArmored: k.hasPrivateKey ? 'present' : '',
					privateState: k.privateState,
					isCurrent: k.isCurrent,
					transitions: []
				}))
			});
			if (!c.valid) {
				expect(listed).toBeNull();
				return;
			}
			expect(listed).not.toBeNull();
			expect(listed!.filter((k) => !k.released).map((k) => k.keyVersion)).toEqual(c.held ?? []);
			expect(listed!.filter((k) => k.released).map((k) => k.keyVersion)).toEqual(c.released ?? []);
		});
	}
});
