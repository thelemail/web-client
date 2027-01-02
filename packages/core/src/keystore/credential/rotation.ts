import type { Json } from '../productkeys/canonical';
import { encodeCanonical } from '../productkeys/canonical';
import { b64encode, bytesEqual, requireUuid } from '../productkeys/encoding';
import { transcriptHash } from '../productkeys/envelope';
import { fail } from '../productkeys/errors';
import type { MigrationBinding, ProjectedState, RemovedPasskey } from './statement';
import { bindingFields, counter, digest, dropPasskeys, HASH_LEN, indexHash, recoveryCredentialHash, TARGET_PROFILE } from './statement';

const STAGED_TYPE = 'thelemail-amk-rotation-staged/v1';
const STAGED_DOMAIN = 'thelemail/amk-rotation-staged/v1';
const MAX_LOCKED_KEYS = 1024;

export type KeyScope = 'external' | 'internal-pq';

export interface LockedKeyHash {
	scope: KeyScope;
	keyVersion: number;
	privateKeyHash: Uint8Array;
}

export interface RotationContext extends MigrationBinding {
	sourceRecoveryEpoch: number;
	sourceAmkEpoch: number;
	targetProfileId: string;
	targetConfigDigest: Uint8Array;
	targetServerKeyEpoch: number;
}

export interface RotationHashes {
	passwordRecordHash: Uint8Array;
	passwordWrapperHash: Uint8Array;
	recoveryRecordHash: Uint8Array;
	recoveryWrapperHash: Uint8Array;
	kitId: string;
	kitWrapperHash: Uint8Array;
	masterKeyId: Uint8Array;
	keys: LockedKeyHash[];
	headHash: Uint8Array;
}

function lockedKeys(keys: LockedKeyHash[]): Json {
	if (keys.length === 0 || keys.length > MAX_LOCKED_KEYS) fail('malformed', 'locked keys');
	const sorted = [...keys].sort((a, b) => (a.scope === b.scope ? a.keyVersion - b.keyVersion : a.scope < b.scope ? -1 : 1));
	return sorted.map((k, i) => {
		if (k.scope !== 'external' && k.scope !== 'internal-pq') fail('malformed', 'locked key scope');
		if (sorted[i - 1]?.scope === k.scope && sorted[i - 1].keyVersion === k.keyVersion) fail('malformed', 'locked keys repeat');
		return { scope: k.scope, keyVersion: counter(k.keyVersion, 1), privateKeyHash: digest(k.privateKeyHash, 'private key hash') };
	});
}

export function encodeRotationStaged(accountId: string, m: RotationContext, s: RotationHashes): Uint8Array {
	if (m.kind !== 'amk_rotation') fail('malformed', 'migration kind');
	if (m.targetProfileId !== TARGET_PROFILE) fail('malformed', 'target profile');
	if (s.masterKeyId.length === 0 || s.masterKeyId.length > HASH_LEN) fail('malformed', 'master key id');
	return encodeCanonical({
		type: STAGED_TYPE,
		...bindingFields(accountId, m),
		sourceRecoveryEpoch: counter(m.sourceRecoveryEpoch),
		sourceAmkEpoch: counter(m.sourceAmkEpoch),
		targetProfileId: m.targetProfileId,
		targetConfigDigest: digest(m.targetConfigDigest, 'config digest'),
		targetServerKeyEpoch: counter(m.targetServerKeyEpoch, 1),
		passwordRecordHash: digest(s.passwordRecordHash, 'password record hash'),
		passwordWrapperHash: digest(s.passwordWrapperHash, 'password wrapper hash'),
		recoveryRecordHash: digest(s.recoveryRecordHash, 'recovery record hash'),
		recoveryWrapperHash: digest(s.recoveryWrapperHash, 'recovery wrapper hash'),
		kitId: requireUuid(s.kitId),
		kitWrapperHash: digest(s.kitWrapperHash, 'kit wrapper hash'),
		masterKeyId: b64encode(s.masterKeyId),
		keys: lockedKeys(s.keys),
		headHash: digest(s.headHash, 'head hash')
	});
}

export function rotationStagedDigest(accountId: string, m: RotationContext, s: RotationHashes): Promise<Uint8Array> {
	return transcriptHash(STAGED_DOMAIN, encodeRotationStaged(accountId, m, s));
}

export function rotatedRecoveryHash(accountId: string, m: RotationContext, kitId: string, recordHash: Uint8Array): Promise<Uint8Array> {
	return recoveryCredentialHash({
		accountId,
		credentialId: m.migrationId,
		kitId,
		profileId: m.targetProfileId,
		configDigest: m.targetConfigDigest,
		serverKeyEpoch: m.targetServerKeyEpoch,
		recoveryEpoch: m.sourceRecoveryEpoch + 1,
		recordHash
	});
}

export interface Commitment {
	credential: Uint8Array;
	slot: Uint8Array;
}

export interface AmkRotation {
	id: string;
	sourcePassword: Commitment;
	targetPassword: Commitment;
	sourceRecovery: { credential: Uint8Array | null; slot: Uint8Array | null };
	targetRecovery: Commitment;
	pausedPasskeys: RemovedPasskey[];
}

export interface RotatedState extends ProjectedState {
	amkEpoch: number;
}

function replaceHash(hashes: Uint8Array[], source: Uint8Array | null, target: Uint8Array): Uint8Array[] {
	if (target.length !== HASH_LEN) fail('malformed', 'target hash');
	const at = source ? indexHash(hashes, source) : hashes.length;
	if (hashes.some((h) => bytesEqual(h, target))) fail('context', 'the target is already active');
	return hashes.toSpliced(at, source ? 1 : 0, target);
}

export function projectRotation(r: AmkRotation, from: RotatedState): RotatedState {
	requireUuid(r.id);
	const swap = (hashes: Uint8Array[], part: keyof Commitment) =>
		replaceHash(replaceHash(hashes, r.sourcePassword[part], r.targetPassword[part]), r.sourceRecovery[part], r.targetRecovery[part]);
	return dropPasskeys(
		{
			authEpoch: counter(from.authEpoch) + 1,
			sessionEpoch: counter(from.sessionEpoch) + 1,
			recoveryEpoch: counter(from.recoveryEpoch) + 1,
			amkEpoch: counter(from.amkEpoch) + 1,
			credentialHashes: swap(from.credentialHashes, 'credential'),
			slotHashes: swap(from.slotHashes, 'slot')
		},
		r.pausedPasskeys
	);
}
