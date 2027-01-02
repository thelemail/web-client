import {
	getStagedMasterKey,
	proveCredential,
	registerMigrationTarget,
	stageMasterKey,
	startMasterKeyReplacement,
	targetLoginComplete,
	targetLoginInit,
	type RotationSlot,
	type TargetLoginResult
} from '$core/api/credentialMigrations';
import { listMyKeys } from '$core/api/me';
import type { AccountKeyListResponse, TargetProof, TwoFactorPending } from '$core/api/types';
import { withKeyLock } from '$core/keys/uid-sync';
import { keystore } from '$core/keystore/keystore-client';
import type { CredentialTargetStartResponse, LockedAccountKey, RotationRegistration, SourceCredential } from '$core/keystore/protocol';
import {
	abandonMigration,
	activate,
	CredentialMigrationError,
	guarded,
	headState,
	recordMigration,
	required,
	resend,
	settleHead,
	sourceOf,
	type MigrationStep,
	type MigrationTicket
} from './credential-migration';

interface Secrets {
	password: string;
	phrase: string;
}

export interface ReplacementOptions extends Secrets {
	accountId: string;
	onStep?: (step: MigrationStep) => void;
}

export interface PendingReplacement {
	ticket: MigrationTicket;
	source: SourceCredential;
	operationId: string;
	recoveryOperationId: string;
	twoFactor: TwoFactorPending;
	onStep?: (step: MigrationStep) => void;
}

export type ReplacementOutcome = { status: 'complete' } | { status: 'twoFactorRequired'; pending: PendingReplacement };

const forget = (operationId: string) => {
	keystore.opaqueAbandonOperation({ operationId }).catch((err) => console.warn('master key: a login was not dropped', err));
};

export function lockedKeys({ keys }: AccountKeyListResponse): LockedAccountKey[] {
	return keys.flatMap(({ scope, keyVersion, encryptedPrivateKey }) => (encryptedPrivateKey ? [{ scope: scope ?? 'external', keyVersion, encryptedPrivateKey }] : []));
}

async function register(ticket: MigrationTicket, slot: RotationSlot, starting: Promise<CredentialTargetStartResponse>): Promise<RotationRegistration> {
	const start = required(await starting);
	try {
		const { registrationResponse } = await resend(() => registerMigrationTarget(ticket.migrationId, ticket.grant, start.registrationRequest, slot));
		return { operationId: start.operationId, registrationResponse };
	} catch (err) {
		forget(start.operationId);
		throw err;
	}
}

async function stage(ticket: MigrationTicket, source: SourceCredential, { password, phrase }: Secrets): Promise<void> {
	const { accountId, migrationId, grant } = ticket;
	const opened: string[] = [];
	try {
		const byPassword = await register(ticket, 'password', keystore.credentialTargetStart({ accountId, password }));
		opened.push(byPassword.operationId);
		const byPhrase = await register(ticket, 'recovery', keystore.credentialEnrollStart({ accountId, phrase }));
		opened.push(byPhrase.operationId);
		const [successor, keys] = await Promise.all([headState(accountId), listMyKeys(accountId)]);
		const { staged } = required(
			await keystore.rotationStage({ accountId, source, password: byPassword, recovery: byPhrase, phrase, origin: location.origin, keys: lockedKeys(keys), successor })
		);
		await resend(() => stageMasterKey(migrationId, grant, staged));
	} finally {
		opened.forEach(forget);
	}
}

async function signIn(ticket: MigrationTicket, slot: RotationSlot, secret: { password: string } | { phrase: string }): Promise<{ operationId: string; result: TargetLoginResult }> {
	const { accountId, migrationId, grant } = ticket;
	const { operationId, ke1 } = await keystore.opaqueStartAuth(secret);
	try {
		const { challengeId, ke2 } = await targetLoginInit(migrationId, grant, ke1, slot);
		const { ke3 } = required(await keystore.opaqueFinishAuth({ operationId, accountId, ke2 }));
		return { operationId, result: await targetLoginComplete(migrationId, grant, challengeId, ke3, slot) };
	} catch (err) {
		forget(operationId);
		throw err;
	}
}

type Proven = Omit<PendingReplacement, 'twoFactor'>;

async function proveAndActivate({ ticket, source, operationId, recoveryOperationId, onStep }: Proven, target: TargetProof | undefined): Promise<void> {
	const { accountId, migrationId, grant } = ticket;
	if (target?.migrationId !== migrationId) throw new CredentialMigrationError('refused', 'the proof grant names another migration');
	onStep?.('proving');
	const { staged } = await resend(() => getStagedMasterKey(migrationId, target.grant));
	const proved = required(await keystore.rotationVerify({ accountId, source, operationId, recoveryOperationId, staged, challenge: target.challenge }));
	await resend(() => proveCredential(migrationId, target.grant, proved.proof, proved.signature));
	onStep?.('activating');
	await activate(ticket, grant);
}

async function prove(ticket: MigrationTicket, source: SourceCredential, { password, phrase, onStep }: ReplacementOptions): Promise<ReplacementOutcome> {
	const recovery = await signIn(ticket, 'recovery', { phrase });
	try {
		if (!recovery.result.recoveryProved) throw new CredentialMigrationError('refused', 'the recovery words were not accepted');
		const { operationId, result } = await signIn(ticket, 'password', { password });
		const proven: Proven = { ticket, source, operationId, recoveryOperationId: recovery.operationId, onStep };
		if (result.twoFactor) return { status: 'twoFactorRequired', pending: { ...proven, twoFactor: result.twoFactor } };
		try {
			await proveAndActivate(proven, result.targetProof);
		} catch (err) {
			forget(operationId);
			throw err;
		}
		return { status: 'complete' };
	} catch (err) {
		forget(recovery.operationId);
		throw err;
	}
}

export async function replaceMasterKey(options: ReplacementOptions): Promise<ReplacementOutcome> {
	const { accountId, onStep } = options;
	onStep?.('staging');
	await settleHead(accountId);
	return withKeyLock(accountId, async () => {
		const operationId = crypto.randomUUID();
		const started = await resend(() => startMasterKeyReplacement(accountId, operationId));
		const { kind, migrationId } = started.migration;
		const ticket: MigrationTicket = { accountId, kind, migrationId, grant: started.migrationGrant };
		recordMigration(ticket);
		const source = sourceOf(started);
		return guarded(ticket, async () => {
			await stage(ticket, source, options);
			return prove(ticket, source, options);
		});
	});
}

export function completeReplacement(pending: PendingReplacement, target: TargetProof | undefined): Promise<void> {
	return withKeyLock(pending.ticket.accountId, () => guarded(pending.ticket, () => proveAndActivate(pending, target)));
}

export async function abandonReplacement({ ticket, operationId, recoveryOperationId }: PendingReplacement): Promise<void> {
	forget(operationId);
	forget(recoveryOperationId);
	await abandonMigration(ticket);
}
