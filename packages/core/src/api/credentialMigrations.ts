import { apiFetch } from './client';
import type { AssertionCredential, AttestationCredential } from '$core/auth/webauthn';
import type { RemovedPasskeyHashes, StagedCredential, StagedPasskey, StagedRotation, TargetCredentialMigration } from '$core/keystore/protocol';
import type { AliasKeyGrant } from './aliases';
import type { CryptoStateResponse } from './productKeys';
import type { AccountKeyListResponse, CredentialMigrationOffer, TargetProof, TwoFactorPending } from './types';

export type CredentialMigrationState = 'open' | 'staged' | 'proven' | 'activating' | 'active' | 'abandoned';

export interface CredentialMigration extends TargetCredentialMigration {
	state: CredentialMigrationState;
	expiresAt: string;
	stagedDigest?: string;
	transitionId?: string;
	closeReason?: 'cancelled' | 'superseded' | 'source_changed' | 'expired';
}

export interface CredentialMigrationStarted {
	migration: CredentialMigration;
	sourceRecordHash: string;
	sourceWrapperHash?: string;
	removedRecordHash?: string;
	removedWrapperHash?: string;
	removedKitId?: string;
	removedPasskeys?: RemovedPasskeyHashes[];
	headRequired: boolean;
	migrationGrant: string;
	migrationGrantTtlSeconds: number;
}

export interface PasskeyEnrolmentStarted {
	started: CredentialMigrationStarted;
	slotId: string;
	rpId: string;
	prfInput: string;
	publicKey: unknown;
	resumed?: RegisteredPasskey;
}

export interface RegisteredPasskey {
	webauthnCredentialId: string;
	publicKeyHash: string;
}

export interface StagedPasskeyState {
	migration: CredentialMigration;
	descriptor: string;
	staged: StagedPasskey;
}

export interface ResetAccountState {
	state: CryptoStateResponse;
	pqState?: CryptoStateResponse;
	keys: AccountKeyListResponse;
	aliasKeys: AliasKeyGrant[];
	sources?: unknown;
}

export interface TargetLoginResult {
	twoFactor?: TwoFactorPending;
	targetProof?: TargetProof;
	recoveryProved?: boolean;
}

export type RotationSlot = 'password' | 'recovery';

const BASE = '/v1/auth/migrations';
const at = (migrationId: string, step = '') => `${BASE}/${encodeURIComponent(migrationId)}${step}`;
const post = (body: unknown) => ({ method: 'POST', body, skipAuth: true, headers: { 'X-Client': 'web' } }) as const;

export function startPasswordMigration(accountId: string, operationId: string) {
	return apiFetch<CredentialMigrationStarted>(BASE, { method: 'POST', body: { operationId }, accountId });
}

export function startLoginMigration(offer: CredentialMigrationOffer, operationId: string) {
	return apiFetch<CredentialMigrationStarted>(`${BASE}/from-login`, post({ grantToken: offer.grant, operationId }));
}

export function startRecoveryEnrolment(accountId: string, operationId: string, kitId: string) {
	return apiFetch<CredentialMigrationStarted>(`${BASE}/recovery-enrolment`, { method: 'POST', body: { operationId, kitId }, accountId });
}

export function startRecoveryReset(resetToken: string, operationId: string) {
	return apiFetch<CredentialMigrationStarted>(`${BASE}/from-recovery`, post({ resetToken, operationId, removesPasskeys: true }));
}

export function getResetAccountState(migrationId: string, grantToken: string) {
	return apiFetch<ResetAccountState>(at(migrationId, '/account-state'), { method: 'GET', skipAuth: true, headers: { 'X-Migration-Grant': grantToken } });
}

export function registerMigrationTarget(migrationId: string, grantToken: string, registrationRequest: string, slot?: RotationSlot) {
	return apiFetch<{ registrationResponse: string }>(at(migrationId, '/registration'), post({ grantToken, registrationRequest, slot }));
}

export function stageCredential(migrationId: string, grantToken: string, staged: StagedCredential) {
	return apiFetch<CredentialMigration>(at(migrationId, '/stage'), post({ grantToken, staged }));
}

export function targetLoginInit(migrationId: string, grantToken: string, ke1: string, slot?: RotationSlot) {
	return apiFetch<{ challengeId: string; ke2: string; challengeTtlSeconds: number }>(`${BASE}/target/init`, post({ migrationId, grantToken, ke1, slot }));
}

export function targetLoginComplete(migrationId: string, grantToken: string, challengeId: string, ke3: string, slot?: RotationSlot) {
	return apiFetch<TargetLoginResult>(`${BASE}/target/complete`, post({ migrationId, grantToken, challengeId, ke3, slot }));
}

export function getStagedCredential(migrationId: string, targetProof: string) {
	return apiFetch<{ migration: CredentialMigration; staged: StagedCredential }>(at(migrationId, '/staged-state'), {
		method: 'GET',
		skipAuth: true,
		headers: { 'X-Migration-Grant': targetProof }
	});
}

export function proveCredential(migrationId: string, grantToken: string, proof: string, signature: string) {
	return apiFetch<CredentialMigration>(at(migrationId, '/prove'), post({ grantToken, proof, signature }));
}

export function activateCredential(migrationId: string, grantToken: string) {
	return apiFetch<CredentialMigration>(at(migrationId, '/activate'), post({ grantToken }));
}

export function getCredentialMigration(accountId: string, migrationId: string) {
	return apiFetch<CredentialMigration>(at(migrationId), { method: 'GET', accountId });
}

export function cancelCredentialMigration(accountId: string, migrationId: string) {
	return apiFetch<CredentialMigration>(at(migrationId, '/cancel'), { method: 'POST', accountId });
}

export function getMasterKeyReplacement(accountId: string) {
	return apiFetch<{ available: boolean }>(`${BASE}/amk-rotation`, { method: 'GET', accountId });
}

export function startMasterKeyReplacement(accountId: string, operationId: string) {
	return apiFetch<CredentialMigrationStarted>(`${BASE}/amk-rotation`, { method: 'POST', body: { operationId }, accountId });
}

export function stageMasterKey(migrationId: string, grantToken: string, staged: StagedRotation) {
	return apiFetch<CredentialMigration>(at(migrationId, '/amk-rotation/stage'), post({ grantToken, staged }));
}

export function getStagedMasterKey(migrationId: string, targetProof: string) {
	return apiFetch<{ migration: CredentialMigration; staged: StagedRotation }>(at(migrationId, '/amk-rotation/staged-state'), {
		method: 'GET',
		skipAuth: true,
		headers: { 'X-Migration-Grant': targetProof }
	});
}

export function startPasskeyEnrolment(accountId: string, operationId: string, passkeyId?: string) {
	return apiFetch<PasskeyEnrolmentStarted>(`${BASE}/passkey-enrolment`, { method: 'POST', body: { operationId, passkeyId }, accountId });
}

export function startPasskeyRemoval(accountId: string, operationId: string, passkeyId: string) {
	return apiFetch<CredentialMigrationStarted>(`${BASE}/passkey-removal`, { method: 'POST', body: { operationId, passkeyId }, accountId });
}

export function registerMigrationPasskey(migrationId: string, grantToken: string, name: string, credential: AttestationCredential) {
	return apiFetch<RegisteredPasskey>(at(migrationId, '/passkey/registration'), post({ grantToken, name, credential }));
}

export function stagePasskey(migrationId: string, grantToken: string, staged: StagedPasskey) {
	return apiFetch<CredentialMigration>(at(migrationId, '/passkey/stage'), post({ grantToken, staged }));
}

export function passkeyTargetInit(migrationId: string, grantToken: string) {
	return apiFetch<{ publicKey: unknown }>(at(migrationId, '/passkey/target/init'), post({ grantToken }));
}

export function passkeyTargetComplete(migrationId: string, grantToken: string, credential: AssertionCredential) {
	return apiFetch<TargetProof>(at(migrationId, '/passkey/target/complete'), post({ grantToken, credential }));
}

export function getStagedPasskey(migrationId: string, targetProof: string) {
	return apiFetch<StagedPasskeyState>(at(migrationId, '/passkey/staged-state'), {
		method: 'GET',
		skipAuth: true,
		headers: { 'X-Migration-Grant': targetProof }
	});
}
