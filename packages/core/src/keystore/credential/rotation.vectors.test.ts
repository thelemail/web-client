// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import vectors from '../../interop/vectors/amk-rotation.json';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode } from '../productkeys/encoding';
import { verifyTranscript } from '../productkeys/pgp';
import type { KeyScope, RotationContext, RotationHashes } from './rotation';
import { encodeRotationStaged, projectRotation, rotatedRecoveryHash, rotationStagedDigest } from './rotation';
import { encodeProof, PROOF_DOMAIN } from './statement';

const MIGRATION = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';

interface Pair {
	credential: string | null;
	slot: string | null;
}

interface State {
	authEpoch: number;
	sessionEpoch: number;
	recoveryEpoch: number;
	amkEpoch: number;
	credentials: string[];
	slots: string[];
}

interface Projection {
	name: string;
	from: State;
	sourcePassword: Pair;
	targetPassword: Pair;
	sourceRecovery: Pair;
	targetRecovery: Pair;
	pausedPasskeys: Pair[] | null;
	next: State | null;
}

const opt = (s: string | null) => (s === null ? null : b64decode(s));
const pair = (p: Pair) => ({ credential: b64decode(p.credential!), slot: b64decode(p.slot!) });

function parse(staged: string): { accountId: string; context: RotationContext; hashes: RotationHashes } {
	const s = JSON.parse(staged);
	return {
		accountId: s.accountId,
		context: { ...s, targetConfigDigest: b64decode(s.targetConfigDigest) },
		hashes: {
			passwordRecordHash: b64decode(s.passwordRecordHash),
			passwordWrapperHash: b64decode(s.passwordWrapperHash),
			recoveryRecordHash: b64decode(s.recoveryRecordHash),
			recoveryWrapperHash: b64decode(s.recoveryWrapperHash),
			kitId: s.kitId,
			kitWrapperHash: b64decode(s.kitWrapperHash),
			masterKeyId: b64decode(s.masterKeyId),
			keys: s.keys.map((k: { scope: KeyScope; keyVersion: number; privateKeyHash: string }) => ({ ...k, privateKeyHash: b64decode(k.privateKeyHash) })),
			headHash: b64decode(s.headHash)
		}
	};
}

describe('master key rotation statements agree with trust', () => {
	it.each(vectors.cases)('encodes $name', async (c) => {
		const { accountId, context, hashes } = parse(c.staged);
		const shuffled = { ...hashes, keys: [...hashes.keys].reverse() };
		expect(encodeRotationStaged(accountId, context, shuffled)).toEqual(utf8(c.staged));
		const digest = await rotationStagedDigest(accountId, context, shuffled);
		expect(b64encode(digest)).toBe(c.stagedDigest);
		expect(b64encode(await rotatedRecoveryHash(accountId, context, hashes.kitId, hashes.recoveryRecordHash))).toBe(c.recoveryCredentialHash);
		const proof = encodeProof(accountId, context, digest, b64decode(c.challenge));
		expect(proof).toEqual(utf8(c.proof));
		const key = await openpgp.readKey({ armoredKey: vectors.signingKey });
		await expect(verifyTranscript(PROOF_DOMAIN, proof, b64decode(c.signature), key)).resolves.toBeUndefined();
	});

	it.each(vectors.projections as Projection[])('projects $name', (p) => {
		const project = () =>
			projectRotation(
				{
					id: MIGRATION,
					sourcePassword: pair(p.sourcePassword),
					targetPassword: pair(p.targetPassword),
					sourceRecovery: { credential: opt(p.sourceRecovery.credential), slot: opt(p.sourceRecovery.slot) },
					targetRecovery: pair(p.targetRecovery),
					pausedPasskeys: (p.pausedPasskeys ?? []).map(pair)
				},
				{ ...p.from, credentialHashes: p.from.credentials.map(b64decode), slotHashes: p.from.slots.map(b64decode) }
			);
		if (!p.next) {
			expect(project).toThrow();
			return;
		}
		const { credentials, slots, ...epochs } = p.next;
		const next = project();
		expect(next).toMatchObject(epochs);
		expect(next.credentialHashes.map(b64encode)).toEqual(credentials);
		expect(next.slotHashes.map(b64encode)).toEqual(slots);
	});

	it('refuses statements trust would not encode', () => {
		const { accountId, context, hashes } = parse(vectors.cases[0].staged);
		const encode = (change: Partial<RotationHashes>, m: Partial<RotationContext> = {}) => () => encodeRotationStaged(accountId, { ...context, ...m }, { ...hashes, ...change });
		expect(encode({})).not.toThrow();
		expect(encode({ keys: [] })).toThrow();
		expect(encode({ keys: [hashes.keys[0], hashes.keys[0]] })).toThrow();
		expect(encode({ keys: [{ ...hashes.keys[0], keyVersion: 0 }] })).toThrow();
		expect(encode({ headHash: new Uint8Array(31) })).toThrow();
		expect(encode({ masterKeyId: new Uint8Array(0) })).toThrow();
		expect(encode({}, { kind: 'password_change' })).toThrow();
		expect(encode({}, { targetProfileId: 'opaque-next' })).toThrow();
		expect(encode({}, { targetServerKeyEpoch: 0 })).toThrow();
	});
});
