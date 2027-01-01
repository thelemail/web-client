// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import vectors from '../../interop/vectors/passkey-credential.json';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode, sha256 } from '../productkeys/encoding';
import { verifyTranscript } from '../productkeys/pgp';
import { encodePasskeyDescriptor, encodePasskeyStaged, openPasskeySlot, parsePasskeyDescriptor, passkeyHash, passkeyStagedDigest, sealPasskeySlot } from './passkey';
import type { CredentialMigrationKind } from './statement';
import { effectsOf, encodeProof, encodeStaged, projectState, PROOF_DOMAIN } from './statement';

interface Projection {
	name: string;
	kind: CredentialMigrationKind;
	authEpoch: number;
	sessionEpoch: number;
	recoveryEpoch: number;
	credentials: string[];
	slots: string[];
	source?: string;
	targetCredential?: string;
	targetSlot?: string;
	removed?: string;
	removedPasskeys?: { credential: string; slot: string }[];
	refused?: boolean;
	nextAuthEpoch: number;
	nextSessionEpoch: number;
	nextRecoveryEpoch: number;
	nextCredentials: string[];
	nextSlots: string[];
}

const opt = (s: string | undefined) => (s ? b64decode(s) : null);
const slotOf = async (s: string | undefined) => (s ? sha256(b64decode(s)) : null);

describe('passkey credentials agree with trust', () => {
	it.each(vectors.credentials)('describes and opens a $name', async (c) => {
		const d = parsePasskeyDescriptor(utf8(c.descriptor));
		expect(encodePasskeyDescriptor(d)).toEqual(utf8(c.descriptor));
		expect(b64encode(await passkeyHash(d))).toBe(c.hash);
		const amk = b64decode(c.masterKey);
		const output = b64decode(c.prfOutput);
		expect(await openPasskeySlot(output, d, utf8(c.wrapper))).toEqual(amk);
		const resealed = await sealPasskeySlot(output, d, c, amk);
		expect(await openPasskeySlot(output, d, resealed)).toEqual(amk);
	});

	it.each(vectors.refused)('refuses $name', async (c) => {
		await expect((async () => openPasskeySlot(b64decode(c.prfOutput), parsePasskeyDescriptor(utf8(c.descriptor)), utf8(c.wrapper)))()).rejects.toThrow();
	});

	it.each(vectors.staged)('encodes a $name', async (c) => {
		const s = JSON.parse(c.staged);
		const hashes = { credentialHash: b64decode(s.credentialHash), wrapperHash: b64decode(s.wrapperHash), masterKeyId: b64decode(s.masterKeyId), headHash: b64decode(s.headHash) };
		expect(encodePasskeyStaged(s.accountId, s, hashes)).toEqual(utf8(c.staged));
		const digest = await passkeyStagedDigest(s.accountId, s, hashes);
		expect(b64encode(digest)).toBe(c.digest);
		const proof = encodeProof(s.accountId, s, digest, b64decode(c.challenge));
		expect(proof).toEqual(utf8(c.proof));
		const key = await openpgp.readKey({ armoredKey: vectors.signingKey });
		await expect(verifyTranscript(PROOF_DOMAIN, proof, b64decode(c.signature), key)).resolves.toBeUndefined();
	});

	it.each(vectors.projections as Projection[])('projects $name', async (p) => {
		const sourceSlot = await slotOf(p.source);
		const removedSlot = await slotOf(p.removed);
		const project = () =>
			projectState(
				{
					id: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
					sourceCredential: opt(p.source),
					targetCredential: opt(p.targetCredential),
					sourceSlot,
					targetSlot: opt(p.targetSlot),
					...(removedSlot ? { removed: { credential: b64decode(p.removed!), slot: removedSlot, committed: true } } : {}),
					removedPasskeys: p.removedPasskeys?.map((r) => ({ credential: b64decode(r.credential), slot: b64decode(r.slot) })),
					effects: effectsOf(p.kind)
				},
				{
					authEpoch: p.authEpoch,
					sessionEpoch: p.sessionEpoch,
					recoveryEpoch: p.recoveryEpoch,
					credentialHashes: p.credentials.map(b64decode),
					slotHashes: p.slots.map(b64decode)
				}
			);
		if (p.refused) {
			expect(project).toThrow();
			return;
		}
		const next = project();
		expect(next).toMatchObject({ authEpoch: p.nextAuthEpoch, sessionEpoch: p.nextSessionEpoch, recoveryEpoch: p.nextRecoveryEpoch });
		expect(next.credentialHashes.map(b64encode)).toEqual(p.nextCredentials);
		expect(next.slotHashes.map(b64encode)).toEqual(p.nextSlots);
	});

	it('keeps passkey and password statements apart', () => {
		const s = JSON.parse(vectors.staged[0].staged);
		const h = b64decode(s.headHash);
		expect(() => encodePasskeyStaged(s.accountId, { ...s, kind: 'password_change' }, { credentialHash: h, wrapperHash: h, masterKeyId: h, headHash: h })).toThrow();
		expect(() =>
			encodeStaged(s.accountId, { ...s, targetProfileId: 'opaque-current', targetConfigDigest: h, targetServerKeyEpoch: 1 }, { recordHash: h, wrapperHash: h, masterKeyId: h, protectedKeyHash: null, headHash: h })
		).toThrow();
	});
});
