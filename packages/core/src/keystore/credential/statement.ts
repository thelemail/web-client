import type * as openpgp from 'openpgp';
import type { Json } from '../productkeys/canonical';
import { encodeCanonical, utf8 } from '../productkeys/canonical';
import { b64encode, bytesEqual, concat, requireUuid, sha256 } from '../productkeys/encoding';
import { transcriptHash } from '../productkeys/envelope';
import { fail } from '../productkeys/errors';
import { signTranscript } from '../productkeys/pgp';

export type PasskeyMigrationKind = 'passkey_enroll' | 'passkey_remove';
export type CredentialMigrationKind = 'srp_to_opaque' | 'opaque_reregister' | 'password_change' | 'recovery_enroll' | 'recovery_reset' | 'amk_rotation' | PasskeyMigrationKind;

export interface MigrationEffects {
	advancesAuth: boolean;
	advancesRecovery: boolean;
	revokesSessions: boolean;
	passkey?: 'adds' | 'removes';
}

export const TARGET_PROFILE = 'opaque-current';
export const TARGET_CONFIG_DIGEST = 'A3Lau4YJdLLi7vqA/LIwX3Cf7v4bZigK2SgMvtnebzI=';

const STAGED_TYPE = 'thelemail-credential-staged/v1';
const PROOF_TYPE = 'thelemail-credential-proof/v1';
const STAGED_DOMAIN = 'thelemail/credential-staged/v1';
export const PROOF_DOMAIN = 'thelemail/credential-proof/v1';
const RECORD_DOMAIN = 'thelemail/credential-record/v1';
const RECOVERY_TYPE = 'thelemail-recovery-credential/v1';
const RECOVERY_DOMAIN = 'thelemail/recovery-credential/v1';
const CHALLENGE_LEN = 32;
export const HASH_LEN = 32;

const EFFECTS: Record<CredentialMigrationKind, MigrationEffects> = {
	srp_to_opaque: { advancesAuth: true, advancesRecovery: false, revokesSessions: false },
	opaque_reregister: { advancesAuth: true, advancesRecovery: false, revokesSessions: false },
	password_change: { advancesAuth: true, advancesRecovery: false, revokesSessions: true },
	recovery_enroll: { advancesAuth: false, advancesRecovery: true, revokesSessions: false },
	recovery_reset: { advancesAuth: true, advancesRecovery: true, revokesSessions: true },
	amk_rotation: { advancesAuth: true, advancesRecovery: true, revokesSessions: true },
	passkey_enroll: { advancesAuth: false, advancesRecovery: false, revokesSessions: false, passkey: 'adds' },
	passkey_remove: { advancesAuth: false, advancesRecovery: false, revokesSessions: false, passkey: 'removes' }
};

export interface MigrationBinding {
	migrationId: string;
	operationId: string;
	kind: CredentialMigrationKind;
	sourceAuthEpoch: number;
	sourceCredentialGeneration: number;
	sourceSessionEpoch: number;
}

export interface MigrationContext extends MigrationBinding {
	targetProfileId: string;
	targetConfigDigest: Uint8Array;
	targetServerKeyEpoch: number;
	sourceRecoveryEpoch?: number;
	kitId?: string;
}

export interface StagedHashes {
	recordHash: Uint8Array;
	wrapperHash: Uint8Array;
	masterKeyId: Uint8Array;
	protectedKeyHash: Uint8Array | null;
	headHash: Uint8Array | null;
}

export function effectsOf(kind: CredentialMigrationKind): MigrationEffects {
	if (!Object.hasOwn(EFFECTS, kind)) fail('malformed', 'migration kind');
	return EFFECTS[kind];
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

export function counter(n: number, min = 0): number {
	if (!Number.isSafeInteger(n) || n < min) fail('malformed', 'counter');
	return n;
}

export function digest(b: Uint8Array, name: string, len = HASH_LEN): string {
	if (b.length !== len) fail('malformed', name);
	return b64encode(b);
}

export function bindingFields(accountId: string, m: MigrationBinding): { [key: string]: Json } {
	effectsOf(m.kind);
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

function recoveryBinding(m: MigrationContext): { [key: string]: Json } {
	const recovery = effectsOf(m.kind).advancesRecovery;
	if (recovery !== (m.sourceRecoveryEpoch !== undefined) || (m.kind === 'recovery_enroll') !== (m.kitId !== undefined)) fail('malformed', 'recovery binding');
	return {
		...(m.sourceRecoveryEpoch !== undefined ? { sourceRecoveryEpoch: counter(m.sourceRecoveryEpoch) } : {}),
		...(m.kitId !== undefined ? { kitId: requireUuid(m.kitId) } : {})
	};
}

export interface RecoveryCredential {
	accountId: string;
	credentialId: string;
	kitId: string;
	profileId: string;
	configDigest: Uint8Array;
	serverKeyEpoch: number;
	recoveryEpoch: number;
	recordHash: Uint8Array;
}

export function encodeRecoveryCredential(c: RecoveryCredential): Uint8Array {
	if (c.profileId !== TARGET_PROFILE) fail('malformed', 'recovery credential profile');
	return encodeCanonical({
		type: RECOVERY_TYPE,
		accountId: requireUuid(c.accountId),
		credentialId: requireUuid(c.credentialId),
		kitId: requireUuid(c.kitId),
		profileId: c.profileId,
		configDigest: digest(c.configDigest, 'config digest'),
		serverKeyEpoch: counter(c.serverKeyEpoch, 1),
		recoveryEpoch: counter(c.recoveryEpoch, 1),
		recordHash: digest(c.recordHash, 'record hash')
	});
}

export function recoveryCredentialHash(c: RecoveryCredential): Promise<Uint8Array> {
	return transcriptHash(RECOVERY_DOMAIN, encodeRecoveryCredential(c));
}

export async function credentialHash(accountId: string, m: MigrationContext, record: Uint8Array): Promise<Uint8Array> {
	recoveryBinding(m);
	if (m.kind !== 'recovery_enroll') return record;
	return recoveryCredentialHash({
		accountId,
		credentialId: m.migrationId,
		kitId: m.kitId!,
		profileId: m.targetProfileId,
		configDigest: m.targetConfigDigest,
		serverKeyEpoch: m.targetServerKeyEpoch,
		recoveryEpoch: m.sourceRecoveryEpoch! + 1,
		recordHash: record
	});
}

export function encodeStaged(accountId: string, m: MigrationContext, s: StagedHashes): Uint8Array {
	if (effectsOf(m.kind).passkey || m.kind === 'amk_rotation') fail('malformed', 'migration kind');
	const fromSrp = m.kind === 'srp_to_opaque';
	if (fromSrp !== (s.protectedKeyHash !== null)) fail('malformed', 'protected key');
	if (fromSrp && s.headHash) fail('malformed', 'an account without a master key has no head');
	if (m.targetProfileId !== TARGET_PROFILE) fail('malformed', 'target profile');
	if (s.masterKeyId.length === 0) fail('malformed', 'master key id');
	return encodeCanonical({
		type: STAGED_TYPE,
		...bindingFields(accountId, m),
		...recoveryBinding(m),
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

export function encodeProof(accountId: string, m: MigrationBinding, staged: Uint8Array, challenge: Uint8Array): Uint8Array {
	return encodeCanonical({
		type: PROOF_TYPE,
		...bindingFields(accountId, m),
		challenge: digest(challenge, 'challenge', CHALLENGE_LEN),
		stagedDigest: digest(staged, 'staged digest')
	});
}

export async function signProof(proof: Uint8Array, key: openpgp.PrivateKey): Promise<Uint8Array> {
	return signTranscript(PROOF_DOMAIN, proof, key);
}

export interface RemovedPasskey {
	credential: Uint8Array;
	slot: Uint8Array;
}

export interface HeadMigration {
	id: string;
	sourceCredential: Uint8Array | null;
	targetCredential: Uint8Array | null;
	sourceSlot: Uint8Array | null;
	targetSlot: Uint8Array | null;
	removed?: { credential: Uint8Array; slot: Uint8Array; committed: boolean };
	removedPasskeys?: RemovedPasskey[];
	effects: MigrationEffects;
}

export interface ProjectedState {
	authEpoch: number;
	sessionEpoch: number;
	recoveryEpoch: number;
	credentialHashes: Uint8Array[];
	slotHashes: Uint8Array[];
}

export function indexHash(hashes: Uint8Array[], want: Uint8Array | null): number {
	const at = want?.length === HASH_LEN ? hashes.findIndex((h) => bytesEqual(h, want)) : -1;
	if (at < 0) fail('context', 'source is not an active credential');
	return at;
}

function projectHashes(m: HeadMigration, hashes: Uint8Array[], source: Uint8Array | null, target: Uint8Array | null, removed: Uint8Array | undefined): Uint8Array[] {
	if (target?.length !== HASH_LEN) fail('malformed', 'target hash');
	const { advancesAuth, advancesRecovery } = m.effects;
	if ((advancesAuth && advancesRecovery) !== (removed !== undefined)) fail('malformed', 'removed hash');
	const out = [...hashes];
	if (removed) out.splice(indexHash(out, removed), 1);
	if (!source && !advancesAuth) return [...out, target];
	out[indexHash(out, source)] = target;
	return out;
}

export function dropPasskeys<T extends ProjectedState>(state: T, removed: RemovedPasskey[]): T {
	const credentialHashes = [...state.credentialHashes];
	const slotHashes = [...state.slotHashes];
	for (const p of removed) {
		credentialHashes.splice(indexHash(credentialHashes, p.credential), 1);
		slotHashes.splice(indexHash(slotHashes, p.slot), 1);
	}
	return { ...state, credentialHashes, slotHashes };
}

function projectPasskey(m: HeadMigration, s: ProjectedState): ProjectedState {
	const { advancesAuth, advancesRecovery, revokesSessions, passkey } = m.effects;
	const removed = m.removedPasskeys ?? [];
	if (advancesAuth || advancesRecovery || revokesSessions || m.sourceCredential || m.sourceSlot || m.removed) fail('malformed', 'passkey migration');
	if (passkey === 'removes') {
		if (removed.length !== 1 || m.targetCredential || m.targetSlot) fail('malformed', 'passkey migration');
		return dropPasskeys(s, removed);
	}
	const { targetCredential, targetSlot } = m;
	if (targetCredential?.length !== HASH_LEN || targetSlot?.length !== HASH_LEN || removed.length > 0) fail('malformed', 'passkey migration');
	if (s.credentialHashes.some((h) => bytesEqual(h, targetCredential)) || s.slotHashes.some((h) => bytesEqual(h, targetSlot))) {
		fail('context', 'the passkey is already active');
	}
	return { ...s, credentialHashes: [...s.credentialHashes, targetCredential], slotHashes: [...s.slotHashes, targetSlot] };
}

export function projectState(m: HeadMigration, s: ProjectedState): ProjectedState {
	requireUuid(m.id);
	if (m.effects.passkey) return projectPasskey(m, s);
	const { advancesAuth, advancesRecovery, revokesSessions } = m.effects;
	if (!advancesAuth && !advancesRecovery) fail('malformed', 'migration effects');
	const next = {
		authEpoch: s.authEpoch + (advancesAuth ? 1 : 0),
		sessionEpoch: s.sessionEpoch + (revokesSessions ? 1 : 0),
		recoveryEpoch: s.recoveryEpoch + (advancesRecovery ? 1 : 0),
		credentialHashes: projectHashes(m, s.credentialHashes, m.sourceCredential, m.targetCredential, m.removed?.credential),
		slotHashes: projectHashes(m, s.slotHashes, m.sourceSlot, m.targetSlot, m.removed?.slot)
	};
	if (!m.removedPasskeys?.length) return next;
	if (!advancesAuth || !advancesRecovery) fail('malformed', 'removed passkeys');
	return dropPasskeys(next, m.removedPasskeys);
}
