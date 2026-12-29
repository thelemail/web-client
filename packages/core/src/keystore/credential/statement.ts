import type * as openpgp from 'openpgp';
import type { Json } from '../productkeys/canonical';
import { encodeCanonical, utf8 } from '../productkeys/canonical';
import { b64encode, bytesEqual, concat, requireUuid, sha256 } from '../productkeys/encoding';
import { transcriptHash } from '../productkeys/envelope';
import { fail } from '../productkeys/errors';
import { signTranscript } from '../productkeys/pgp';

export type CredentialMigrationKind = 'srp_to_opaque' | 'opaque_reregister' | 'password_change';

export const TARGET_PROFILE = 'opaque-current';
export const TARGET_CONFIG_DIGEST = '0372dabb860974b2e2eefa80fcb2305f709feefe1b66280ad9280cbed9de6f32';

const STAGED_TYPE = 'thelemail-credential-staged/v1';
const PROOF_TYPE = 'thelemail-credential-proof/v1';
const STAGED_DOMAIN = 'thelemail/credential-staged/v1';
export const PROOF_DOMAIN = 'thelemail/credential-proof/v1';
const RECORD_DOMAIN = 'thelemail/credential-record/v1';
const CHALLENGE_LEN = 32;
const HASH_LEN = 32;

const KINDS: readonly string[] = ['srp_to_opaque', 'opaque_reregister', 'password_change'];

export interface MigrationContext {
	migrationId: string;
	operationId: string;
	kind: CredentialMigrationKind;
	sourceAuthEpoch: number;
	sourceCredentialGeneration: number;
	sourceSessionEpoch: number;
	targetProfileId: string;
	targetConfigDigest: Uint8Array;
	targetServerKeyEpoch: number;
}

export interface StagedHashes {
	recordHash: Uint8Array;
	wrapperHash: Uint8Array;
	masterKeyId: Uint8Array;
	protectedKeyHash: Uint8Array | null;
	headHash: Uint8Array | null;
}

export function revokesSessions(kind: CredentialMigrationKind): boolean {
	return kind === 'password_change';
}

export function recordHash(...parts: Uint8Array[]): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [utf8(RECORD_DOMAIN), new Uint8Array([0])];
	for (const p of parts) {
		const length = new Uint8Array(8);
		new DataView(length.buffer).setBigUint64(0, BigInt(p.length));
		chunks.push(length, p);
	}
	return sha256(concat(...chunks));
}

function counter(n: number, min = 0): number {
	if (!Number.isSafeInteger(n) || n < min) fail('malformed', 'counter');
	return n;
}

function digest(b: Uint8Array, name: string, len = HASH_LEN): string {
	if (b.length !== len) fail('malformed', name);
	return b64encode(b);
}

function context(accountId: string, m: MigrationContext): { [key: string]: Json } {
	if (!KINDS.includes(m.kind)) fail('malformed', 'migration kind');
	return {
		accountId: requireUuid(accountId),
		migrationId: requireUuid(m.migrationId),
		operationId: requireUuid(m.operationId),
		kind: m.kind,
		sourceAuthEpoch: counter(m.sourceAuthEpoch),
		sourceCredentialGeneration: counter(m.sourceCredentialGeneration),
		sourceSessionEpoch: counter(m.sourceSessionEpoch)
	};
}

export function encodeStaged(accountId: string, m: MigrationContext, s: StagedHashes): Uint8Array {
	const fromSrp = m.kind === 'srp_to_opaque';
	if (fromSrp !== (s.protectedKeyHash !== null)) fail('malformed', 'protected key');
	if (fromSrp && s.headHash) fail('malformed', 'an account without a master key has no head');
	if (m.targetProfileId !== TARGET_PROFILE) fail('malformed', 'target profile');
	if (s.masterKeyId.length === 0) fail('malformed', 'master key id');
	return encodeCanonical({
		type: STAGED_TYPE,
		...context(accountId, m),
		targetProfileId: m.targetProfileId,
		targetConfigDigest: digest(m.targetConfigDigest, 'config digest'),
		targetServerKeyEpoch: counter(m.targetServerKeyEpoch, 1),
		recordHash: digest(s.recordHash, 'record hash'),
		wrapperHash: digest(s.wrapperHash, 'wrapper hash'),
		masterKeyId: b64encode(s.masterKeyId),
		protectedKeyHash: s.protectedKeyHash ? digest(s.protectedKeyHash, 'protected key hash') : null,
		headHash: s.headHash ? digest(s.headHash, 'head hash') : null
	});
}

export function stagedDigest(accountId: string, m: MigrationContext, s: StagedHashes): Promise<Uint8Array> {
	return transcriptHash(STAGED_DOMAIN, encodeStaged(accountId, m, s));
}

export function encodeProof(accountId: string, m: MigrationContext, staged: Uint8Array, challenge: Uint8Array): Uint8Array {
	return encodeCanonical({
		type: PROOF_TYPE,
		...context(accountId, m),
		challenge: digest(challenge, 'challenge', CHALLENGE_LEN),
		stagedDigest: digest(staged, 'staged digest')
	});
}

export async function signProof(proof: Uint8Array, key: openpgp.PrivateKey): Promise<Uint8Array> {
	return signTranscript(PROOF_DOMAIN, proof, key);
}

export interface HeadMigration {
	id: string;
	sourceCredential: Uint8Array;
	targetCredential: Uint8Array;
	sourceSlot: Uint8Array;
	targetSlot: Uint8Array;
	revokesSessions: boolean;
}

export interface ProjectedState {
	authEpoch: number;
	sessionEpoch: number;
	credentialHashes: Uint8Array[];
	slotHashes: Uint8Array[];
}

function replaceHash(hashes: Uint8Array[], source: Uint8Array, target: Uint8Array): Uint8Array[] {
	if (target.length !== HASH_LEN) fail('malformed', 'target hash');
	const at = hashes.findIndex((h) => bytesEqual(h, source));
	if (source.length !== HASH_LEN || at < 0) fail('context', 'source is not an active credential');
	return hashes.map((h, i) => (i === at ? target : h));
}

export function projectState(m: HeadMigration, s: ProjectedState): ProjectedState {
	requireUuid(m.id);
	return {
		authEpoch: s.authEpoch + 1,
		sessionEpoch: s.sessionEpoch + (m.revokesSessions ? 1 : 0),
		credentialHashes: replaceHash(s.credentialHashes, m.sourceCredential, m.targetCredential),
		slotHashes: replaceHash(s.slotHashes, m.sourceSlot, m.targetSlot)
	};
}
