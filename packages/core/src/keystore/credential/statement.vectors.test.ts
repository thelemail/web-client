// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import vectors from '../../interop/vectors/credential-migration.json';
import profile from '../../interop/vectors/opaque-profile.json';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode } from '../productkeys/encoding';
import { verifyTranscript } from '../productkeys/pgp';
import type { CredentialMigrationKind, MigrationContext, StagedHashes } from './statement';
import { credentialHash, effectsOf, encodeProof, encodeRecoveryCredential, encodeStaged, projectState, PROOF_DOMAIN, recordHash, recoveryCredentialHash, signProof, stagedDigest, TARGET_CONFIG_DIGEST, TARGET_PROFILE } from './statement';

const opt = (s: string | null) => (s === null ? null : b64decode(s));

interface Projection {
	name: string;
	kind: CredentialMigrationKind;
	authEpoch: number;
	sessionEpoch: number;
	recoveryEpoch: number;
	credentials: string[];
	sourceCredential?: string;
	removedCredential?: string;
	targetCredential: string;
	nextAuthEpoch: number;
	nextSessionEpoch: number;
	nextRecoveryEpoch: number;
	nextCredentials: string[];
}

function parse(staged: string): { accountId: string; context: MigrationContext; hashes: StagedHashes } {
	const s = JSON.parse(staged);
	return {
		accountId: s.accountId,
		context: { ...s, targetConfigDigest: b64decode(s.targetConfigDigest) },
		hashes: {
			recordHash: b64decode(s.recordHash),
			wrapperHash: b64decode(s.wrapperHash),
			masterKeyId: b64decode(s.masterKeyId),
			protectedKeyHash: opt(s.protectedKeyHash),
			headHash: opt(s.headHash)
		}
	};
}

describe('credential statements agree with trust', () => {
	it('pins the published OPAQUE profile', () => {
		expect(profile.configDigest).toBe(Buffer.from(TARGET_CONFIG_DIGEST, 'base64').toString('hex'));
		expect(JSON.parse(profile.profile).profileId).toBe(TARGET_PROFILE);
	});

	it.each(vectors.records)('hashes a record: $name', async (r) => {
		expect(b64encode(await recordHash(...r.parts.map(b64decode)))).toBe(r.digest);
	});

	it.each(vectors.cases)('encodes $name', async (c) => {
		const { accountId, context, hashes } = parse(c.staged);
		expect(encodeStaged(accountId, context, hashes)).toEqual(utf8(c.staged));
		const digest = await stagedDigest(accountId, context, hashes);
		expect(b64encode(digest)).toBe(c.digest);
		expect(b64encode(await credentialHash(accountId, context, hashes.recordHash))).toBe(c.credentialHash);
		const proof = encodeProof(accountId, context, digest, b64decode(c.challenge));
		expect(proof).toEqual(utf8(c.proof));
		const key = await openpgp.readKey({ armoredKey: vectors.signingKey });
		await expect(verifyTranscript(PROOF_DOMAIN, proof, b64decode(c.signature), key)).resolves.toBeUndefined();
	});

	it.each(vectors.recoveryCredentials)('describes a $name', async (c) => {
		const d = JSON.parse(c.descriptor);
		const described = { ...d, recordHash: b64decode(d.recordHash), configDigest: b64decode(d.configDigest) };
		expect(encodeRecoveryCredential(described)).toEqual(utf8(c.descriptor));
		expect(b64encode(await recoveryCredentialHash(described))).toBe(c.hash);
	});

	it.each(vectors.projections as Projection[])('projects $name', (p) => {
		const source = p.sourceCredential ? b64decode(p.sourceCredential) : null;
		const removed = p.removedCredential ? b64decode(p.removedCredential) : null;
		const target = b64decode(p.targetCredential);
		const next = projectState(
			{
				id: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
				sourceCredential: source,
				targetCredential: target,
				sourceSlot: source,
				targetSlot: target,
				...(removed ? { removed: { credential: removed, slot: removed, committed: true } } : {}),
				effects: effectsOf(p.kind)
			},
			{
				authEpoch: p.authEpoch,
				sessionEpoch: p.sessionEpoch,
				recoveryEpoch: p.recoveryEpoch,
				credentialHashes: p.credentials.map(b64decode),
				slotHashes: p.credentials.map(b64decode)
			}
		);
		expect(next).toMatchObject({ authEpoch: p.nextAuthEpoch, sessionEpoch: p.nextSessionEpoch, recoveryEpoch: p.nextRecoveryEpoch });
		expect(next.credentialHashes.map(b64encode)).toEqual(p.nextCredentials);
		expect(next.slotHashes.map(b64encode)).toEqual(p.nextCredentials);
	});

	it('refuses statements trust would not encode', () => {
		const { accountId, context, hashes } = parse(vectors.cases[0].staged);
		expect(() => encodeStaged(accountId, context, { ...hashes, protectedKeyHash: hashes.recordHash })).toThrow();
		expect(() => encodeStaged(accountId, { ...context, kind: 'srp_to_opaque' }, hashes)).toThrow();
		expect(() => encodeStaged(accountId, { ...context, kind: 'recovery_enroll', sourceRecoveryEpoch: 1 }, hashes)).toThrow();
		expect(() => encodeStaged(accountId, { ...context, kitId: accountId }, hashes)).toThrow();
		expect(() => encodeStaged(accountId, { ...context, targetProfileId: 'opaque-next' }, hashes)).toThrow();
		expect(() => encodeStaged(accountId, { ...context, targetServerKeyEpoch: 0 }, hashes)).toThrow();
		expect(() => encodeProof(accountId, context, hashes.recordHash, new Uint8Array(31))).toThrow();
	});

	it('signs a proof its own verifier accepts', async () => {
		const { accountId, context, hashes } = parse(vectors.cases[0].staged);
		const { privateKey } = await openpgp.generateKey({ type: 'curve25519', userIDs: [{ email: 'calloway@thelemail.test' }], format: 'object', config: { v6Keys: true } });
		const proof = encodeProof(accountId, context, hashes.recordHash, new Uint8Array(32));
		await expect(verifyTranscript(PROOF_DOMAIN, proof, await signProof(proof, privateKey), privateKey.toPublic())).resolves.toBeUndefined();
	});
});
