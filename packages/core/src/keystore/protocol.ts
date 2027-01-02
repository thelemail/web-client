import type { KitEvidence } from './recoverykit/format';
import type { LockedKey } from './recoverykit/kit';
import type { RecoveryKitErrorCode } from './recoverykit/errors';
import type { KeyScope } from './credential/rotation';
import type { CredentialMigrationKind, MigrationBinding } from './credential/statement';
import type { ConversionOutput, SecretBundleUpload } from './productkeys/convert';
import type { Availability } from './productkeys/productBundle';
import type { ProductReadInput, ReadInput, ReadResult, StoredBundle } from './productkeys/read';
import type { ProductKeysErrorCode } from './productkeys/errors';
import type { SuccessorOutput } from './productkeys/successor';
import type { MailCandidateUpload, StoredCandidate, StoredCommittedMailKeys } from './productkeys/mailCandidate';
import type { CustodyJournal } from '$core/custody/journal';
import type { DecryptedAttachmentHeader } from '$core/mail/attframe';
import type { Scope } from './pgp/profileAdapter';
import type { MailProfileId } from '../keys/mailShapes';

export interface AccountStatus {
	accountId: string;
	email: string;
	unlocked: boolean;
	hasPersistent: boolean;
	authScheme: 'srp_v1' | 'opaque_v1';
	mailOnly?: boolean;
}

export interface StatusResponse {
	accounts: AccountStatus[];
}

export interface AccountScopedArgs {
	accountId: string;
}

export interface EnrollPersistentArgs extends AccountScopedArgs {
	serverHalf: string;
	wrapKey?: ArrayBuffer;
}

export interface TryRestoreFromPersistentArgs extends AccountScopedArgs {
	serverHalf: string;
	wrapKey?: ArrayBuffer;
}

export interface RestoreResponse {
	ok: boolean;
	accountId?: string;
	email?: string;
	reason?: 'no_persistent' | 'server_half_unavailable' | 'unwrap_failed';
}

export type { Scope };

export type ProfileFailureCode = 'profile_violation' | 'unsupported' | 'trailing_data' | 'resource_limit' | 'too_many_recipients';

export interface DecryptArgs extends AccountScopedArgs {
	scope: Scope;
	ciphertextArmored?: string;
	ciphertextBinary?: Uint8Array;
	binary?: boolean;
	verificationKeysArmored?: string[];
	keyFingerprintHex?: string;
}

export type SignatureState = 'valid' | 'invalid' | 'none' | 'unknown_key';

export interface SignatureVerdict {
	state: SignatureState;
	reason?: 'pq_signature_missing';
	postQuantum?: boolean;
	keyFingerprintHex?: string;
	signedAtMillis?: number;
	issuerKeyIdHex?: string;
	issuerFingerprintHex?: string;
	previousKeyRetiredAtMillis?: number;
	keyFingerprintsHex?: string[];
}

export type DecryptResponse =
	| { ok: true; plaintext: string; signature?: SignatureVerdict }
	| { ok: true; plaintextBinary: Uint8Array; signature?: SignatureVerdict }
	| { ok: false; code: 'locked' | 'invalid_ciphertext' | 'no_matching_key' | ProfileFailureCode | 'unknown' };

export type AttachmentFailureCode =
	| 'locked'
	| 'invalid_ciphertext'
	| 'no_matching_key'
	| 'network'
	| 'unknown';

export interface AttachmentHeaderArgs extends AccountScopedArgs {
	url: string;
	headers?: Record<string, string>;
	keyFingerprintHex?: string;
}

export type AttachmentHeaderResponse =
	| { ok: true; header: DecryptedAttachmentHeader }
	| { ok: false; code: AttachmentFailureCode };

export interface AttachmentBytesArgs extends AccountScopedArgs {
	url: string;
	headers?: Record<string, string>;
	attachmentId?: string;
	keyFingerprintHex?: string;
}

export type AttachmentBytesResponse =
	| { ok: true; header: DecryptedAttachmentHeader; payload: Blob }
	| { ok: false; code: AttachmentFailureCode };

export type AccountKeyScope = 'external' | 'internal-pq';

export interface GetPublicKeyArgs extends AccountScopedArgs {
	aliasId?: string;
	scope?: AccountKeyScope;
}

export type GetPublicKeyResponse =
	| { ok: true; publicKeyArmored: string; fingerprint: Uint8Array; keyVersion?: number }
	| { ok: false; code: 'locked' | 'no_key' };

export interface AccountKeyTransitionInput {
	previousKeyFingerprintHex: string;
	signature: Uint8Array;
}

export type AccountKeyPrivateState =
	| 'available'
	| 'migration-only'
	| 'archive-only'
	| 'destroyed-managed'
	| 'unavailable';

export interface AccountKeyInput {
	keyVersion: number;
	fingerprintHex: string;
	publicKeyArmored?: string;
	encryptedPrivateKeyArmored: string;
	privateState?: AccountKeyPrivateState;
	isCurrent: boolean;
	transitions: AccountKeyTransitionInput[];
}

export interface LoadAccountKeysArgs extends AccountScopedArgs {
	currentVersion: number;
	keys: AccountKeyInput[];
	pqCurrentVersion?: number;
	pqKeys?: AccountKeyInput[];
}

export type LoadAccountKeysFailureCode = 'locked' | 'not_opaque' | 'key_list_invalid';

export type LoadAccountKeysResponse =
	| {
			ok: true;
			loaded: string[];
			failed: number[];
			unverified: number[];
			released: number[];
			currentFingerprintHex: string;
			keyVersion: number;
			currentChanged: boolean;
			pqFingerprintHex?: string;
			pqKeyVersion?: number;
	  }
	| { ok: false; code: LoadAccountKeysFailureCode };

export interface AccountKeySummary {
	scope: AccountKeyScope;
	fingerprintHex: string;
	keyVersion: number;
	isCurrent: boolean;
}

export type ListAccountKeysArgs = AccountScopedArgs;

export type ListAccountKeysResponse =
	| { ok: true; keys: AccountKeySummary[]; keyVersion: number }
	| { ok: false; code: 'locked' };

export interface PrepareKeyRotationArgs extends AccountScopedArgs {
	emails: string[];
	expectedKeyVersion: number;
	scope?: AccountKeyScope;
	serverClockOffsetMs?: number;
}

export interface PreparedKeyTransition {
	previousKeyFingerprintHex: string;
	signature: Uint8Array;
}

export type PrepareKeyRotationFailureCode =
	| 'locked'
	| 'not_opaque'
	| 'no_emails'
	| 'stale_key_version'
	| 'key_history_incomplete'
	| 'unknown';

export type PrepareKeyRotationResponse =
	| {
			ok: true;
			scope: AccountKeyScope;
			publicKeyArmored: string;
			encryptedPrivateKey: string;
			fingerprintHex: string;
			keyVersion: number;
			transitions: PreparedKeyTransition[];
			proofOfPossession?: Uint8Array;
			pqEndorsement?: PreparedKeyTransition;
	  }
	| { ok: false; code: PrepareKeyRotationFailureCode };

export interface CommitKeyRotationArgs extends AccountScopedArgs {
	fingerprintHex: string;
	scope?: AccountKeyScope;
}

export type CommitKeyRotationResponse =
	| { ok: true; keyVersion: number }
	| { ok: false; code: 'locked' | 'no_pending_rotation' };

export type AbandonKeyRotationArgs = AccountScopedArgs;

export interface ReformatKeyWithUidsArgs extends AccountScopedArgs {
	emails: string[];
	historyEvents: Uint8Array[];
	scope?: AccountKeyScope;
}

export type ReformatKeyFailureCode =
	| 'locked'
	| 'no_key_password'
	| 'fingerprint_changed'
	| 'unusable_key'
	| 'no_emails'
	| 'no_history'
	| 'secret_missing'
	| 'unknown';

export type ReformatKeyWithUidsResponse =
	| { ok: true; unchanged: true }
	| { ok: true; unchanged: false; publicKeyArmored: string; encryptedPrivateKey: string }
	| { ok: false; code: ReformatKeyFailureCode };

export interface CommitReformattedKeyArgs extends AccountScopedArgs {
	encryptedPrivateKey: string;
}

export type CommitReformattedKeyResponse =
	| { ok: true }
	| { ok: false; code: 'locked' | 'no_key_password' | 'invalid' };

export interface EncryptArgs extends AccountScopedArgs {
	recipientPublicKeyArmored: string;
	plaintext: Uint8Array;
	signWithVaultKey?: boolean;
	aliasId?: string;
}

export type EncryptResponse =
	| { ok: true; ciphertext: Uint8Array }
	| { ok: false; code: 'locked' | 'invalid_recipient_key' | 'profile_violation' | 'too_many_recipients' | 'unknown' };

export interface EncryptToKeysArgs extends AccountScopedArgs {
	scope: Scope;
	recipientPublicKeysArmored: string[];
	plaintext: Uint8Array;
	signWithVaultKey?: boolean;
	aliasId?: string;
}

export interface SignDetachedArgs extends AccountScopedArgs {
	data: Uint8Array;
}

export type SignDetachedResponse =
	| { ok: true; signature: Uint8Array; keyFingerprintHex: string }
	| { ok: false; code: 'locked' | 'product_identity' | 'unknown' };

export interface CalendarDelegationContext {
	productKeyEpoch: number;
	delegationRevision: number;
}

export interface SignInvitationArgs extends AccountScopedArgs, CalendarDelegationContext {
	calendarId: string;
	eventId: string;
	uid: string;
	method: 'REQUEST' | 'CANCEL';
	sequence: number;
	recipients: string[];
	content: Uint8Array;
	membershipRevision: number;
	operationId: string;
}

export interface SignReplyArgs extends AccountScopedArgs, CalendarDelegationContext {
	organizerAccountId: string;
	calendarId: string;
	eventId: string;
	uid: string;
	sequence: number;
	content: Uint8Array;
	operationId: string;
}

export interface SignFreeBusyArgs extends AccountScopedArgs, CalendarDelegationContext {
	calendarId: string;
	itemId: string;
	privacy: 'busy' | 'shared';
	revision: number;
	rangeStart: number;
	rangeEnd: number;
	windows: [number, number][];
}

export interface SignCalendarGrantArgs extends AccountScopedArgs, CalendarDelegationContext {
	calendarId: string;
	keyVersion: number;
	keyFingerprint: Uint8Array;
	memberAccountId: string;
	role: 'owner' | 'editor' | 'viewer';
	recipientPublicKey: Uint8Array;
	wrappedKey: Uint8Array;
}

export type CalendarStatementResponse =
	| { ok: true; statement: Uint8Array; signature: Uint8Array; signerFingerprint: Uint8Array }
	| { ok: false; code: 'locked' | 'not_calendar' | 'invalid' | 'unknown' };

export interface CalendarKeyMember {
	accountId: string;
	role: 'owner' | 'editor' | 'viewer';
	recipientPublicKey: Uint8Array;
}

export interface CreateCalendarKeyArgs extends AccountScopedArgs, CalendarDelegationContext {
	calendarId: string;
	keyVersion: number;
	members: CalendarKeyMember[];
	serverClockOffsetMs?: number;
}

export interface CreatedCalendarGrant {
	accountId: string;
	role: 'owner' | 'editor' | 'viewer';
	memberKeyFingerprint: Uint8Array;
	wrappedPrivateKey: Uint8Array;
	grantStatement: Uint8Array;
	grantSignature: Uint8Array;
}

export type CreateCalendarKeyResponse =
	| { ok: true; publicKeyArmored: string; keyFingerprint: Uint8Array; grants: CreatedCalendarGrant[] }
	| { ok: false; code: 'locked' | 'not_calendar' | 'invalid_recipient_key' | 'unknown' };

export interface CalendarKeyGrantInput {
	calendarId: string;
	keyVersion: number;
	calendarKeyFingerprintHex: string;
	wrappedPrivateKey: Uint8Array;
	isCurrent: boolean;
}

export interface LoadCalendarKeysArgs extends AccountScopedArgs {
	grants: CalendarKeyGrantInput[];
}

export type LoadCalendarKeysResponse =
	| { ok: true; loaded: string[]; failed: { calendarId: string; keyVersion: number }[] }
	| { ok: false; code: 'locked' | 'not_calendar' };

export interface SealIndexArgs extends AccountScopedArgs {
	plaintext: Uint8Array;
}

export type SealIndexResponse =
	| { ok: true; iv: Uint8Array; ciphertext: Uint8Array }
	| { ok: false; code: 'locked' | 'unknown' };

export interface OpenIndexArgs extends AccountScopedArgs {
	iv: Uint8Array;
	ciphertext: Uint8Array;
}

export type OpenIndexResponse =
	| { ok: true; plaintext: Uint8Array }
	| { ok: false; code: 'locked' | 'invalid_ciphertext' | 'unknown' };

export type EncryptToKeysResponse =
	| { ok: true; armored: string }
	| { ok: false; code: 'locked' | 'invalid_recipient_key' | 'no_recipients' | 'profile_violation' | 'too_many_recipients' | 'unknown' }
	| { ok: false; code: 'external_profile_required'; recipientIndex: number };

export interface PrepareLoginArgs {
	email: string;
	password: string;
	modulus: string;
	salt: string;
	serverPublicEphemeral: string;
}

export interface PrepareLoginResponse {
	clientPublicEphemeral: string;
	clientProof: string;
}

export interface VerifyLoginProofArgs {
	serverProof: string;
}

export type VerifyLoginProofResponse =
	| { ok: true }
	| { ok: false; code: 'invalid_credentials' | 'no_pending_login' };

export interface CompleteLoginUnlockArgs {
	accountId: string;
	encryptedPrivateKey: string;
	keySalt: string;
	srpSalt: string;
}

export type CompleteLoginUnlockResponse =
	| { ok: true; accountId: string; email: string }
	| { ok: false; code: 'no_pending_login' | 'proof_not_verified' | 'invalid_credentials' };

export interface PrepareRegisterArgs {
	email: string;
	password: string;
	modulus: string;
}

export interface PrepareRegisterResponse {
	srpSalt: string;
	srpVerifier: string;
	keySalt: string;
	publicKey: string;
	encryptedPrivateKey: string;
	keyAlgorithm: 'openpgp-curve25519-v6';
}

export interface FinalizeRegisterArgs {
	accountId: string;
}

export type FinalizeRegisterResponse =
	| { ok: true; accountId: string; email: string }
	| { ok: false; code: 'no_pending_register' | 'unwrap_failed' };

export interface PrepareRecoveryLoginArgs {
	email: string;
	phrase: string;
	modulus: string;
	salt: string;
	serverPublicEphemeral: string;
}

export interface PrepareRecoveryLoginResponse {
	clientPublicEphemeral: string;
	clientProof: string;
}

export interface VerifyRecoveryProofArgs {
	serverProof: string;
}

export type VerifyRecoveryProofResponse =
	| { ok: true }
	| { ok: false; code: 'invalid_credentials' | 'no_pending_recovery' };

export interface CompleteRecoveryUnlockArgs {
	encryptedPrivateKey: string;
	keySalt: string;
	resetTokenExpiresInSeconds: number;
}

export type CompleteRecoveryUnlockResponse =
	| { ok: true }
	| { ok: false; code: 'no_pending_recovery' | 'proof_not_verified' | 'invalid_credentials' };

export interface PrepareCredentialResetArgs {
	newPassword: string;
	modulus: string;
}

export type PrepareCredentialResetResponse =
	| {
			ok: true;
			srpSalt: string;
			srpVerifier: string;
			keySalt: string;
			encryptedPrivateKey: string;
	  }
	| { ok: false; code: 'no_pending_reset' | 'reset_expired' };

export interface PrepareDeletionProofArgs extends AccountScopedArgs {
	password: string;
	modulus: string;
	salt: string;
	serverPublicEphemeral: string;
}

export type PrepareDeletionProofResponse =
	| {
			ok: true;
			clientPublicEphemeral: string;
			clientProof: string;
			expectedServerProof: string;
	  }
	| { ok: false; code: 'locked' };

export type InvalidatePersistedVaultArgs = AccountScopedArgs;

export type LockArgs = AccountScopedArgs;
export type ClearArgs = AccountScopedArgs;
export type DisablePersistentArgs = AccountScopedArgs;

export interface VaultChangedBroadcast {
	type: 'vaultChanged';
	accountId: string;
	email: string;
}

export interface LockedBroadcast {
	type: 'locked';
	accountId: string;
}

export interface ClearedBroadcast {
	type: 'cleared';
	accountId: string;
}

export interface ClearedAllBroadcast {
	type: 'clearedAll';
}

export interface PersistentDisabledBroadcast {
	type: 'persistentDisabled';
	accountId: string;
}

export interface AliasKeysChangedBroadcast {
	type: 'aliasKeysChanged';
	accountId: string;
	fingerprints: string[];
}

export interface AccountKeysChangedBroadcast {
	type: 'accountKeysChanged';
	accountId: string;
	fingerprints: string[];
	currentFingerprintHex: string;
	keyVersion: number;
	currentChanged: boolean;
}

export interface CustodyChangedBroadcast {
	type: 'custodyChanged';
	accountId: string;
	email: string;
}

export type Broadcast =
	| VaultChangedBroadcast
	| CustodyChangedBroadcast
	| LockedBroadcast
	| ClearedBroadcast
	| ClearedAllBroadcast
	| PersistentDisabledBroadcast
	| AliasKeysChangedBroadcast
	| AccountKeysChangedBroadcast;

export interface OpaqueStartRegistrationArgs {
	email: string;
	password: string;
}

export interface OpaqueStartRegistrationResponse {
	operationId: string;
	registrationRequest: string;
}

export interface OpaqueFinishRegistrationArgs {
	operationId: string;
	accountId: string;
	registrationResponse: string;
	serverClockOffsetMs?: number;
}

export type OpaqueFinishRegistrationResponse =
	| {
			ok: true;
			opaqueRecord: string;
			wrappedMasterKey: string;
			masterKeyId: string;
			opaqueParamsVersion: number;
			publicKey: string;
			encryptedPrivateKey: string;
	  }
	| { ok: false; code: 'no_pending_operation' };

export interface OpaqueFinalizeRegisterArgs {
	operationId: string;
	accountId: string;
}

export type OpaqueFinalizeRegisterResponse =
	| { ok: true; accountId: string; email: string }
	| { ok: false; code: 'no_pending_operation' | 'unwrap_failed' };

export interface OpaqueAbandonOperationArgs {
	operationId: string;
}

export type OpaqueStartAuthArgs = { email?: string } & ({ password: string; phrase?: undefined } | { phrase: string; password?: undefined });

export interface OpaqueStartAuthResponse {
	operationId: string;
	ke1: string;
}

export interface OpaqueFinishAuthArgs {
	operationId: string;
	accountId: string;
	ke2: string;
}

export type OpaqueFinishAuthResponse =
	| { ok: true; ke3: string }
	| { ok: false; code: 'invalid_credentials' | 'no_pending_operation' };

export interface OpaqueCompleteLoginUnlockArgs {
	operationId: string;
	accountId: string;
	encryptedPrivateKey: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
	serverAuthScheme: 'srp_v1' | 'opaque_v1';
}

export type OpaqueCompleteLoginUnlockResponse =
	| { ok: true; accountId: string; email: string }
	| { ok: false; code: 'no_pending_operation' | 'unwrap_failed' | 'master_key_mismatch' };

export interface OpaqueCompleteRecoveryUnlockArgs {
	operationId: string;
	encryptedPrivateKey: string;
	wrappedMasterKey: string;
	resetTokenExpiresInSeconds: number;
}

export type OpaqueCompleteRecoveryUnlockResponse =
	| { ok: true }
	| { ok: false; code: 'no_pending_operation' | 'invalid_credentials' };

export interface OpaquePrepareAmkRotationArgs extends AccountScopedArgs {
	newPassword: string;
}

export type OpaquePrepareAmkRotationResponse =
	| { ok: true; operationId: string; registrationRequest: string }
	| { ok: false; code: 'no_pending_reset' };

export interface OpaqueFinishAmkRotationArgs {
	operationId: string;
	registrationResponse: string;
}

export type OpaqueFinishAmkRotationResponse =
	| {
			ok: true;
			opaqueRecord: string;
			wrappedMasterKey: string;
			masterKeyId: string;
			opaqueParamsVersion: number;
			encryptedPrivateKey: string;
	  }
	| { ok: false; code: 'no_pending_reset' | 'no_pending_operation' | 'key_history_present' };

export interface TargetCredentialMigration {
	migrationId: string;
	operationId: string;
	kind: CredentialMigrationKind;
	sourceAuthEpoch: number;
	sourceCredentialGeneration: number;
	sourceSessionEpoch: number;
	targetProfileId: string;
	targetConfigDigest: string;
	targetServerKeyEpoch: number;
	sourceRecoveryEpoch?: number;
	sourceAmkEpoch?: number;
	kitId?: string;
}

export interface SourceCredential {
	migration: TargetCredentialMigration;
	sourceRecordHash: string;
	sourceWrapperHash?: string;
	removedRecordHash?: string;
	removedWrapperHash?: string;
	removedKitId?: string;
	removedPasskeys?: RemovedPasskeyHashes[];
}

export interface RemovedPasskeyHashes {
	passkeyId: string;
	credentialHash: string;
	wrapperHash: string;
}

export type PasskeyMigration = MigrationBinding & { slotId?: string; rpId?: string };

export interface EnrolledPasskey {
	webauthnCredentialId: string;
	publicKeyHash: string;
	prfInput: string;
}

export interface StagedPasskey {
	wrapper?: string;
	masterKeyId: string;
	head: string;
	headMac: string;
	authoritySignature: string;
}

export interface PasskeyStageArgs extends AccountScopedArgs {
	migration: PasskeyMigration & { slotId: string; rpId: string };
	passkey: EnrolledPasskey;
	prfOutput: Uint8Array;
	successor: SuccessorState;
}

export interface PasskeyRemoveArgs extends AccountScopedArgs {
	migration: PasskeyMigration;
	removed: RemovedPasskeyHashes;
	successor: SuccessorState;
}

export type PasskeyStageResponse =
	| { ok: true; staged: StagedPasskey }
	| { ok: false; code: 'locked' | 'unsupported' }
	| { ok: false; code: 'rejected'; message: string };

export interface PasskeyVerifyArgs extends AccountScopedArgs {
	migration: PasskeyMigration;
	descriptor: string;
	staged: StagedPasskey;
	prfOutput: Uint8Array;
	secretBundles: StoredBundle[];
	challenge: string;
}

export interface PasskeyUnlockArgs extends AccountScopedArgs {
	email: string;
	rpId: string;
	webauthnCredentialId: string;
	prfInput: string;
	prfOutput: Uint8Array;
	descriptor: string;
	wrapper: string;
	masterKeyId: string;
	encryptedPrivateKey: string;
}

export type PasskeyUnlockResponse = { ok: true } | { ok: false; code: 'unwrap_failed' };

export interface StagedCredential {
	opaqueRecord: string;
	opaqueParamsVersion: number;
	wrappedMasterKey: string;
	masterKeyId: string;
	encryptedPrivateKey?: string;
	head?: string;
	headMac?: string;
	authoritySignature?: string;
}

export interface CredentialTargetStartArgs extends AccountScopedArgs {
	password: string;
}

export interface CredentialEnrollStartArgs extends AccountScopedArgs {
	phrase: string;
}

export type CredentialTargetStartResponse =
	| { ok: true; operationId: string; registrationRequest: string }
	| { ok: false; code: 'locked' | 'unsupported' };

export interface CredentialTargetStageArgs extends AccountScopedArgs {
	operationId: string;
	registrationResponse: string;
	source: SourceCredential;
	successor?: SuccessorState;
}

export type CredentialTargetStageResponse =
	| { ok: true; staged: StagedCredential }
	| { ok: false; code: 'locked' | 'no_pending_operation' | 'unsupported' }
	| { ok: false; code: 'rejected'; message: string };

export interface CredentialTargetVerifyArgs extends AccountScopedArgs {
	operationId: string;
	source: SourceCredential;
	staged: StagedCredential;
	secretBundles: StoredBundle[];
	challenge: string;
}

export type CredentialTargetVerifyResponse =
	| { ok: true; proof: string; signature: string }
	| { ok: false; code: 'locked' | 'no_pending_operation' | 'unsupported' }
	| { ok: false; code: 'rejected'; message: string };

export interface LockedAccountKey {
	scope: KeyScope;
	keyVersion: number;
	encryptedPrivateKey: string;
}

export interface RotatedCredential {
	opaqueRecord: string;
	wrappedMasterKey: string;
}

export interface StagedSecretBundle {
	bundleId: string;
	revision: number;
	kind: SecretBundleUpload['kind'];
	bundle: string;
}

export interface StagedRotation {
	password: RotatedCredential;
	recovery: RotatedCredential;
	opaqueParamsVersion: number;
	masterKeyId: string;
	kitId: string;
	kitWrapper: string;
	keys: LockedAccountKey[];
	secretBundles: StagedSecretBundle[];
	head: string;
	headMac: string;
	authoritySignature: string;
}

export interface RotationRegistration {
	operationId: string;
	registrationResponse: string;
}

export interface RotationStageArgs extends AccountScopedArgs {
	source: SourceCredential;
	password: RotationRegistration;
	recovery: RotationRegistration;
	phrase: string;
	origin: string;
	keys: LockedAccountKey[];
	successor: SuccessorState;
}

export type RotationStageResponse =
	| { ok: true; staged: StagedRotation }
	| { ok: false; code: 'locked' | 'no_pending_operation' | 'unsupported' }
	| { ok: false; code: 'rejected'; message: string };

export interface RotationVerifyArgs extends AccountScopedArgs {
	source: SourceCredential;
	operationId: string;
	recoveryOperationId: string;
	staged: StagedRotation;
	challenge: string;
}

export interface CredentialTargetCommitArgs extends AccountScopedArgs {
	migrationId: string;
}

export type CredentialTargetCommitResponse =
	| { ok: true; persisted: boolean }
	| { ok: false; code: 'locked' | 'no_pending_operation' };

export type CredentialTargetAbandonArgs = AccountScopedArgs;

export interface AliasKeyGrantInput {
	aliasId: string;
	addressId: string;
	email: string;
	name: string;
	keyVersion: number;
	aliasKeyFingerprintHex: string;
	wrappedPrivateKeyArmored: string;
	isCurrent: boolean;
	memberKeyFingerprintHex?: string;
}

export interface LoadAliasKeysArgs extends AccountScopedArgs {
	grants: AliasKeyGrantInput[];
}

export type LoadAliasKeysResponse =
	| { ok: true; loaded: string[]; failed: { aliasId: string; keyVersion: number }[] }
	| { ok: false; code: 'locked' };

export type UnloadAliasKeysArgs = AccountScopedArgs;

export interface CreateAliasKeyRecipient {
	accountId: string;
	publicKeyArmored: string;
}

export interface CreateAliasKeyArgs extends AccountScopedArgs {
	email: string;
	displayName: string;
	recipients: CreateAliasKeyRecipient[];
	serverClockOffsetMs?: number;
}

export interface CreatedAliasKeyGrant {
	accountId: string;
	wrappedPrivateKeyArmored: string;
	memberKeyFingerprintHex: string;
}

export interface CreateSigningDelegationKeyArgs extends AccountScopedArgs {
	email: string;
	label: string;
	validForDays: number;
	serverClockOffsetMs?: number;
}

export type CreateSigningDelegationKeyResponse =
	| {
			ok: true;
			publicKeyArmored: string;
			revokedPublicKeyArmored: string;
			privateKeyArmored: string;
			keyFingerprintHex: string;
			notAfter: string;
	  }
	| { ok: false; code: 'locked' | 'invalid_address' | 'unknown' };

export type CreateAliasKeyResponse =
	| {
			ok: true;
			publicKeyArmored: string;
			keyFingerprintHex: string;
			grants: CreatedAliasKeyGrant[];
			profile: MailProfileId;
			profileReason?: 'recipient_not_pq';
	  }
	| { ok: false; code: 'locked' | 'invalid_recipient_key' | 'no_recipients' | 'unknown' };

export type KeystoreCommand =
	| 'status'
	| 'prepareLogin'
	| 'verifyLoginProof'
	| 'completeLoginUnlock'
	| 'abandonLogin'
	| 'opaqueStartRegistration'
	| 'opaqueFinishRegistration'
	| 'opaqueFinalizeRegister'
	| 'opaqueStartAuth'
	| 'opaqueFinishAuth'
	| 'opaqueCompleteLoginUnlock'
	| 'opaqueAbandonOperation'
	| 'opaqueCompleteRecoveryUnlock'
	| 'opaquePrepareAmkRotation'
	| 'opaqueFinishAmkRotation'
	| 'credentialUpgradeStart'
	| 'credentialEnrollStart'
	| 'credentialResetStart'
	| 'loadRecoveryKeys'
	| 'credentialTargetStart'
	| 'credentialTargetStage'
	| 'credentialTargetVerify'
	| 'credentialTargetCommit'
	| 'credentialTargetAbandon'
	| 'recoveryPhrase'
	| 'rotationStage'
	| 'rotationVerify'
	| 'rotationCommit'
	| 'passkeyStage'
	| 'passkeyVerify'
	| 'passkeyRemove'
	| 'passkeyUnlock'
	| 'prepareRecoveryLogin'
	| 'verifyRecoveryProof'
	| 'completeRecoveryUnlock'
	| 'prepareCredentialReset'
	| 'discardRecovery'
	| 'prepareDeletionProof'
	| 'invalidatePersistedVault'
	| 'lock'
	| 'clear'
	| 'clearAll'
	| 'enrollPersistent'
	| 'tryRestoreFromPersistent'
	| 'disablePersistent'
	| 'attachmentHeader'
	| 'attachmentBytes'
	| 'decrypt'
	| 'loadAliasKeys'
	| 'unloadAliasKeys'
	| 'createAliasKey'
	| 'createSigningDelegationKey'
	| 'getPublicKey'
	| 'loadAccountKeys'
	| 'listAccountKeys'
	| 'prepareKeyRotation'
	| 'commitKeyRotation'
	| 'abandonKeyRotation'
	| 'reformatKeyWithUids'
	| 'commitReformattedKey'
	| 'encrypt'
	| 'encryptToKeys'
	| 'signDetached'
	| 'sealIndex'
	| 'openIndex'
	| 'sealProductFork'
	| 'openProductFork'
	| 'touch'
	| 'checkAccountHead'
	| 'prepareProductKeys'
	| 'prepareSuccessorHead'
	| 'readProductKeys'
	| 'sealProductHandoff'
	| 'createRecoveryKit'
	| 'assembleRecoveryKit'
	| 'refreshRecoveryKit'
	| 'checkRecoveryKit'
	| 'openRecoveryKit'
	| 'exportRecoveryKit'
	| 'adoptHandoff'
	| 'commitHandoff'
	| 'discardHandoff'
	| 'signInvitation'
	| 'signReply'
	| 'signFreeBusy'
	| 'signCalendarGrant'
	| 'createCalendarKey'
	| 'loadCalendarKeys'
	| 'custodyPrepare'
	| 'custodyAdopt'
	| 'custodyStage'
	| 'custodyCommit'
	| 'custodyRetire'
	| 'custodyDiscard'
	| 'openSearchRoot'
	| 'sealSearchArtifact'
	| 'openSearchArtifact'
	| 'deriveSearchDbKey'
	| 'deriveSearchHistoryKey'
	| 'closeSearchSession';

export type VaultMode = 'account' | 'mail' | 'calendar' | 'auth';

export const sendCommands: ReadonlySet<string> = new Set<KeystoreCommand>([
	'encryptToKeys',
	'signDetached',
	'signInvitation',
	'signReply',
	'signFreeBusy',
	'signCalendarGrant'
]);

export const keyChangeCommands: ReadonlySet<string> = new Set<KeystoreCommand>([
	'opaqueStartRegistration',
	'credentialUpgradeStart',
	'createAliasKey',
	'createSigningDelegationKey',
	'createCalendarKey',
	'prepareKeyRotation',
	'reformatKeyWithUids',
	'prepareProductKeys',
	'prepareSuccessorHead'
]);

export const ownKeyCommands: ReadonlySet<string> = new Set<KeystoreCommand>([
	'encrypt',
	'credentialEnrollStart',
	'credentialResetStart',
	'prepareCredentialReset',
	'opaquePrepareAmkRotation',
	'credentialTargetStart',
]);

export const commandVaultModes: Record<KeystoreCommand, readonly VaultMode[]> = {
	status: ['account', 'mail', 'calendar', 'auth'],
	prepareLogin: ['account', 'auth'],
	verifyLoginProof: ['account', 'auth'],
	completeLoginUnlock: ['account', 'auth'],
	abandonLogin: ['account', 'auth'],
	opaqueStartRegistration: ['account', 'auth'],
	opaqueFinishRegistration: ['account', 'auth'],
	opaqueFinalizeRegister: ['account', 'auth'],
	opaqueStartAuth: ['account', 'auth'],
	opaqueFinishAuth: ['account', 'auth'],
	opaqueCompleteLoginUnlock: ['account', 'auth'],
	opaqueAbandonOperation: ['account', 'auth'],
	opaqueCompleteRecoveryUnlock: ['auth'],
	opaquePrepareAmkRotation: ['auth'],
	opaqueFinishAmkRotation: ['auth'],
	credentialUpgradeStart: ['account', 'auth'],
	credentialEnrollStart: ['auth'],
	credentialResetStart: ['auth'],
	loadRecoveryKeys: ['auth'],
	credentialTargetStart: ['account', 'auth'],
	credentialTargetStage: ['account', 'auth'],
	credentialTargetVerify: ['account', 'auth'],
	credentialTargetCommit: ['account', 'auth'],
	credentialTargetAbandon: ['account', 'auth'],
	recoveryPhrase: ['auth'],
	rotationStage: ['auth'],
	rotationVerify: ['auth'],
	rotationCommit: ['auth'],
	passkeyStage: ['auth'],
	passkeyVerify: ['auth'],
	passkeyRemove: ['auth'],
	passkeyUnlock: ['auth'],
	prepareRecoveryLogin: ['auth'],
	verifyRecoveryProof: ['auth'],
	completeRecoveryUnlock: ['auth'],
	prepareCredentialReset: ['auth'],
	discardRecovery: ['auth'],
	prepareDeletionProof: ['account'],
	invalidatePersistedVault: ['account', 'auth'],
	lock: ['account', 'mail', 'calendar', 'auth'],
	clear: ['account', 'mail', 'calendar', 'auth'],
	clearAll: ['account', 'mail', 'calendar', 'auth'],
	enrollPersistent: ['account', 'mail', 'calendar', 'auth'],
	tryRestoreFromPersistent: ['account', 'mail', 'calendar', 'auth'],
	disablePersistent: ['auth'],
	attachmentHeader: ['account', 'mail', 'calendar'],
	attachmentBytes: ['account', 'mail', 'calendar'],
	decrypt: ['account', 'mail', 'calendar'],
	loadAliasKeys: ['account', 'mail'],
	unloadAliasKeys: ['account', 'mail'],
	createAliasKey: ['account', 'mail'],
	createSigningDelegationKey: ['account', 'mail'],
	getPublicKey: ['account', 'mail', 'calendar', 'auth'],
	loadAccountKeys: ['account', 'mail', 'auth'],
	listAccountKeys: ['account', 'mail', 'auth'],
	prepareKeyRotation: ['account', 'auth'],
	commitKeyRotation: ['account', 'auth'],
	abandonKeyRotation: ['account', 'auth'],
	reformatKeyWithUids: ['account', 'auth'],
	commitReformattedKey: ['account', 'auth'],
	encrypt: ['account', 'mail', 'calendar'],
	encryptToKeys: ['account', 'mail', 'calendar'],
	signDetached: ['account', 'mail', 'calendar'],
	signInvitation: ['calendar'],
	signReply: ['calendar'],
	signFreeBusy: ['calendar'],
	signCalendarGrant: ['calendar'],
	createCalendarKey: ['calendar'],
	loadCalendarKeys: ['calendar'],
	sealIndex: ['account', 'mail', 'calendar'],
	openIndex: ['account', 'mail', 'calendar'],
	sealProductFork: ['account'],
	openProductFork: ['calendar'],
	touch: ['auth'],
	checkAccountHead: ['auth'],
	prepareProductKeys: ['auth'],
	prepareSuccessorHead: ['auth'],
	readProductKeys: ['auth'],
	sealProductHandoff: ['auth'],
	createRecoveryKit: ['auth'],
	assembleRecoveryKit: ['auth'],
	refreshRecoveryKit: ['auth'],
	checkRecoveryKit: ['auth'],
	openRecoveryKit: ['auth'],
	exportRecoveryKit: ['auth'],
	adoptHandoff: ['account', 'mail', 'calendar'],
	commitHandoff: ['account', 'mail', 'calendar'],
	discardHandoff: ['account', 'mail', 'calendar'],
	custodyPrepare: ['account'],
	custodyAdopt: ['account'],
	custodyStage: ['account'],
	custodyCommit: ['account', 'mail'],
	custodyRetire: ['mail'],
	custodyDiscard: ['account', 'mail'],
	openSearchRoot: ['mail'],
	sealSearchArtifact: ['mail'],
	openSearchArtifact: ['mail'],
	deriveSearchDbKey: ['mail'],
	deriveSearchHistoryKey: ['mail'],
	closeSearchSession: ['mail']
};

export interface OpenSearchRootArgs extends AccountScopedArgs {
	bundle?: Uint8Array;
	port: MessagePort;
}

export type OpenSearchRootResponse =
	| { ok: true; generationId: string; unlockEpoch: number; productKeyEpoch: number; bundle?: Uint8Array }
	| { ok: false; code: 'locked' | 'unavailable' | 'stale_epoch' | 'invalid' };

export type CloseSearchSessionArgs = AccountScopedArgs;

export type SearchSessionRefusal = { ok: false; code: 'no_session' | 'invalid' | 'too_large' };

export interface SearchArtifactRef {
	kind: 'document' | 'vectors';
	sourceKind: 'message' | 'draft' | 'scheduled';
	sourceId: string;
	contentRevision: number;
	componentEpoch: number;
	extractionRevision: number;
}

export interface SealSearchArtifactArgs extends SearchArtifactRef {
	payload: Uint8Array;
}

export type SealSearchArtifactResponse = { ok: true; artifact: Uint8Array } | SearchSessionRefusal;

export interface OpenSearchArtifactArgs extends SearchArtifactRef {
	artifact: Uint8Array;
}

export type OpenSearchArtifactResponse = { ok: true; payload: Uint8Array } | SearchSessionRefusal;

export interface DeriveSearchDbKeyArgs {
	installationSalt: Uint8Array;
}

export type DeriveSearchDbKeyResponse = { ok: true; key: Uint8Array } | SearchSessionRefusal;

export type SearchSessionCommand =
	| 'sealSearchArtifact'
	| 'openSearchArtifact'
	| 'deriveSearchDbKey'
	| 'deriveSearchHistoryKey'
	| 'claimModelLease'
	| 'renewModelLease'
	| 'releaseModelLease'
	| 'closeSearchSession';

export type ClaimModelLeaseResponse = { ok: true; fence: number } | { ok: false; code: 'busy'; retryMs: number } | SearchSessionRefusal;

export interface ModelLeaseArgs {
	fence: number;
}

export type RenewModelLeaseResponse = { ok: true; live: boolean } | SearchSessionRefusal;

export interface SearchSessionEvent {
	type: 'event';
	event: 'modelFenced';
	fence: number;
}

export interface SearchSessionRequest {
	id: string;
	cmd: SearchSessionCommand;
	args?: unknown;
}

export interface SearchSessionResponse {
	type: 'response';
	id: string;
	value: unknown;
}

export interface CheckAccountHeadArgs extends AccountScopedArgs {
	head: { raw: Uint8Array; mac: Uint8Array } | null;
	logged: boolean;
}

export type CheckAccountHeadResponse =
	| { status: 'verified' | 'unconfirmed' | 'held' }
	| { status: 'refused'; reason: ProductKeysErrorCode; enforced: boolean };

export interface PrepareProductKeysArgs extends AccountScopedArgs {
	scope: {
		stateRevision: number;
		activeKeyEpoch: number;
		activeGeneration: number;
		authEpoch: number;
		recoveryEpoch: number;
		amkEpoch: number;
		minimumWriteProfile: string | null;
		historyEventCount: number;
		keyHistoryRoot: Uint8Array;
	};
	sessionEpoch: number;
	previousHeadHash: Uint8Array | null;
	credentialHashes: Uint8Array[];
	slotHashes: Uint8Array[];
	historyEvents: Uint8Array[];
	availability: { keyId: string; state: Availability }[];
	accountKeys: { armoredEncrypted: string | null; isCurrent: boolean }[];
	aliasKeys: { aliasId: string; keyVersion: number; wrappedPrivateKey: string }[];
	pq?: PostQuantumHistory;
	candidate?: StoredCandidate;
}

export interface PostQuantumHistory {
	historyEventCount: number;
	keyHistoryRoot: Uint8Array;
	historyEvents: Uint8Array[];
	availability: { keyId: string; state: Availability }[];
}

export type PrepareProductKeysResponse =
	| { ok: true; output: ConversionOutput }
	| { ok: false; code: 'locked' | 'unsupported' | 'invalid'; message?: string };

export type PrepareSuccessorHeadArgs = Omit<PrepareProductKeysArgs, 'previousHeadHash' | 'candidate'> & {
	previous: { raw: Uint8Array; mac: Uint8Array };
	secretBundles: StoredBundle[];
	products: ProductReadInput[];
};

export type SuccessorState = Omit<PrepareSuccessorHeadArgs, 'accountId'>;

export type PrepareSuccessorHeadResponse =
	| { ok: true; output: SuccessorOutput | null }
	| { ok: false; code: 'locked' | 'unsupported' | 'invalid'; message?: string };

export type ReadProductKeysArgs = AccountScopedArgs &
	Omit<ReadInput, 'accountId' | 'amk' | 'keyPassword' | 'mailKeys'> & { mailPublicKeysArmored: string[] };

export type ReadProductKeysResponse =
	| { ok: true; result: ReadResult }
	| { ok: false; code: 'locked' | 'unsupported' | 'invalid'; message?: string };

export interface SealProductHandoffArgs extends AccountScopedArgs {
	grant: Uint8Array;
	receiverPublicKey: Uint8Array;
	head: { raw: Uint8Array; mac: Uint8Array };
	secretBundles: StoredBundle[];
}

export type SealProductHandoffResponse =
	| { ok: true; envelope: Uint8Array }
	| { ok: false; code: 'locked' | 'unsupported' | 'invalid'; message?: string };

export interface RecoveryKitSummary {
	kitId: string;
	accountId: string;
	origin: string;
	createdAt: string;
	snapshotRevision: number;
	capturedAt: string;
	stateRevision: number;
	keyEpoch: number;
	headHash: Uint8Array;
	sha256: Uint8Array;
	evidence: KitEvidence | null;
	keys: { keyId: string; purpose: string; keyEpoch: number; fingerprint: string | null }[];
}

export interface RecoveryKitRefusal {
	ok: false;
	code: RecoveryKitErrorCode | 'locked' | 'unsupported' | 'head';
	message?: string;
}

export interface CreateRecoveryKitArgs extends AccountScopedArgs {
	origin: string;
	phrase?: string;
	sources: unknown;
}

export type CreateRecoveryKitResponse = { ok: true; pkg: Uint8Array; phrase: string; summary: RecoveryKitSummary } | RecoveryKitRefusal;

export interface AssembleRecoveryKitArgs extends AccountScopedArgs {
	wrapper: Uint8Array;
	sources: unknown;
}

export interface RefreshRecoveryKitArgs extends AccountScopedArgs {
	previous: Uint8Array;
	sources: unknown;
}

export type RefreshRecoveryKitResponse = { ok: true; pkg: Uint8Array; summary: RecoveryKitSummary } | RecoveryKitRefusal;

export interface CheckRecoveryKitArgs extends AccountScopedArgs {
	pkg: Uint8Array;
}

export type RecoveryKitResponse = { ok: true; summary: RecoveryKitSummary } | RecoveryKitRefusal;

export interface OpenRecoveryKitArgs {
	pkg: Uint8Array;
	phrase: string;
}

export interface ExportRecoveryKitArgs extends OpenRecoveryKitArgs {
	passphrase: string;
}

export type ExportRecoveryKitResponse = { ok: true; keys: LockedKey[] } | RecoveryKitRefusal;

export interface HandoffExpectation {
	issuer: string;
	origin: string;
	clientId: string;
	callback: string;
	destinationSessionId: string;
	receiverKeyDigest: Uint8Array;
	stateHash: Uint8Array;
}

export interface HandoffProductKeys {
	head: { raw: Uint8Array; authority: Uint8Array; transition: Uint8Array | null };
	authorityKey: Uint8Array;
	identityManifest: { record: Uint8Array; signature: Uint8Array };
	bundles: StoredBundle[];
}

export interface AdoptHandoffArgs extends AccountScopedArgs {
	requestId: string;
	product: 'app' | 'calendar';
	email: string;
	envelope: Uint8Array;
	sharedSecret: Uint8Array;
	expect: HandoffExpectation;
	keys: HandoffProductKeys;
	serverHalf: string | null;
}

export type AdoptHandoffResponse =
	| { ok: true; envelopeDigest: Uint8Array; manifestHash: Uint8Array; durable: boolean }
	| { ok: false; code: 'invalid' | 'head_refused'; message?: string };

export interface CommitHandoffArgs extends AccountScopedArgs {
	requestId: string;
}

export type CommitHandoffResponse = { ok: true } | { ok: false; code: 'missing' | 'head_refused' };

export interface SealProductForkArgs extends AccountScopedArgs {
	product: string;
	grants: AliasKeyGrantInput[];
}

export type SealProductForkResponse =
	| { ok: true; payload: string; key: string }
	| { ok: false; code: 'locked' | 'no_keys' };

export interface OpenProductForkArgs {
	product: string;
	accountId: string;
	payload: string;
	key: string;
}

export type OpenProductForkResponse =
	| { ok: true; accountId: string; email: string; keyCount: number }
	| { ok: false; code: 'invalid_payload' | 'wrong_product' | 'wrong_account' };

export interface CustodyScopedArgs extends AccountScopedArgs {
	migrationId: string;
}

export type CustodyRefusal = { ok: false; code: 'locked' | 'unsupported' | 'missing' | 'invalid'; message?: string };

export interface CustodyPrepareArgs extends CustodyScopedArgs {
	amkEpoch: number;
	historyEvents: Uint8Array[];
	availability: { keyId: string; state: Availability }[];
	accountKeys: { armoredEncrypted: string | null; isCurrent: boolean }[];
	aliasKeys: { aliasId: string; keyVersion: number; wrappedPrivateKey: string }[];
}

export type CustodyPrepareResponse = { ok: true; upload: MailCandidateUpload } | CustodyRefusal;

export interface CustodyAdoptArgs extends CustodyScopedArgs {
	source: { kind: 'candidate'; stored: StoredCandidate } | { kind: 'committed'; stored: StoredCommittedMailKeys };
}

export type CustodyAdoptResponse = { ok: true; kind: 'candidate' | 'committed'; digest: Uint8Array; keyCount: number } | CustodyRefusal;

export interface CustodyStageArgs extends CustodyScopedArgs {
	serverHalf: string | null;
}

export type CustodyStageResponse = { ok: true; durable: boolean } | CustodyRefusal;

export interface CustodyCommitArgs extends CustodyScopedArgs {
	journal: CustodyJournal;
}

export type CustodyCommitResponse = { ok: true } | CustodyRefusal;

export interface CustodyRetireArgs extends CustodyScopedArgs {
	journal: CustodyJournal;
}

export type CustodyRetireResponse = { ok: true } | CustodyRefusal;
