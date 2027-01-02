import {
	activateCredential,
	cancelCredentialMigration,
	getCredentialMigration,
	getResetAccountState,
	getStagedCredential,
	proveCredential,
	registerMigrationTarget,
	stageCredential,
	startLoginMigration,
	startPasswordMigration,
	startRecoveryEnrolment,
	startRecoveryReset,
	targetLoginComplete,
	targetLoginInit,
	type CredentialMigration,
	type CredentialMigrationStarted
} from '$core/api/credentialMigrations';
import { ApiCallError, type CredentialMigrationOffer, type TargetProof, type TwoFactorPending } from '$core/api/types';
import { committedBundles, ensureCurrentHead, loadCommittedBundles, resetState, successorState } from '$core/auth/product-keys';
import { requireAccountHead } from '$core/auth/require-account-head';
import type { CredentialMigrationKind } from '$core/keystore/credential/statement';
import { accountKeyArgs } from '$core/keys/accountKeyList';
import { getPersistentHalf } from '$core/api/auth';
import { keystore } from '$core/keystore/keystore-client';
import type { SourceCredential, SuccessorState } from '$core/keystore/protocol';
import { b64decode } from '$core/keystore/productkeys/encoding';
import { parseHeadV2 } from '$core/keystore/productkeys/head';
import type { StoredBundle } from '$core/keystore/productkeys/read';
import { knownPasskeys } from './known-passkeys';
import { isAuthOrigin } from '$core/products';
import { headPublication } from '$core/stores/headPublication.svelte';

export type MigrationStep = 'staging' | 'proving' | 'activating';

export type CredentialFailure = 'locked' | 'refused' | 'unavailable' | 'closed' | 'unknown_outcome';

export class CredentialMigrationError extends Error {
	constructor(
		readonly reason: CredentialFailure,
		detail: string,
		options?: ErrorOptions
	) {
		super(`credential migration: ${detail}`, options);
		this.name = 'CredentialMigrationError';
	}
}

export interface MigrationTicket {
	accountId: string;
	kind: CredentialMigrationKind;
	migrationId: string;
	grant: string;
	background?: boolean;
}

interface Run extends MigrationTicket {
	source: SourceCredential;
	secret: Secret;
	bundles?: StoredBundle[];
	onStep?: (step: MigrationStep) => void;
}

type Secret = { password: string; phrase?: undefined } | { phrase: string; password?: undefined };

export interface PendingCredentialMigration {
	run: Run;
	operationId: string;
	twoFactor: TwoFactorPending;
}

interface PasswordOptions extends Omit<RunOptions, 'secret'> {
	password: string;
}

export type CredentialMigrationOutcome = { status: 'complete' } | { status: 'twoFactorRequired'; pending: PendingCredentialMigration };

interface RunOptions {
	accountId: string;
	secret: Secret;
	background?: boolean;
	onStep?: (step: MigrationStep) => void;
}

const RESEND_ATTEMPTS = 3;
const RESEND_DELAY_MS = 400;
const POLL_MS = 1000;
const POLL_FAILURES = 12;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function lostResponse(err: unknown): boolean {
	return !(err instanceof ApiCallError) || err.status === 0 || err.status >= 500;
}

export async function resend<T>(call: () => Promise<T>): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await call();
		} catch (err) {
			if (!lostResponse(err) || attempt === RESEND_ATTEMPTS) throw err;
			await sleep(RESEND_DELAY_MS * attempt);
		}
	}
}

interface JournalEntry {
	migrationId: string;
	kind: CredentialMigrationKind;
}

const journalKey = (accountId: string) => `thelemail:credential-migration:${accountId}`;

const journal = {
	read(accountId: string): JournalEntry | null {
		try {
			const raw = sessionStorage.getItem(journalKey(accountId));
			return raw ? (JSON.parse(raw) as JournalEntry) : null;
		} catch {
			return null;
		}
	},
	write(accountId: string, entry: JournalEntry): void {
		try {
			sessionStorage.setItem(journalKey(accountId), JSON.stringify(entry));
		} catch (err) {
			console.warn('credential migration: the journal was not stored', err);
		}
	},
	clear(accountId: string): void {
		try {
			sessionStorage.removeItem(journalKey(accountId));
		} catch (err) {
			console.warn('credential migration: the journal was not cleared', err);
		}
	}
};

const replacementKey = (accountId: string) => `thelemail:master-key-replacement:${accountId}`;

const replacement = {
	read(accountId: string): string | null {
		try {
			return localStorage.getItem(replacementKey(accountId));
		} catch {
			return null;
		}
	},
	write(accountId: string, migrationId: string): void {
		try {
			localStorage.setItem(replacementKey(accountId), migrationId);
		} catch (err) {
			console.warn('credential migration: the replacement was not noted', err);
		}
	},
	clear(accountId: string): void {
		try {
			localStorage.removeItem(replacementKey(accountId));
		} catch (err) {
			console.warn('credential migration: the replacement note was not cleared', err);
		}
	}
};

export function recordMigration({ accountId, migrationId, kind }: MigrationTicket): void {
	journal.write(accountId, { migrationId, kind });
	if (kind === 'amk_rotation') replacement.write(accountId, migrationId);
}

type Answer = { ok: true } | { ok: false; code: string; message?: string };

export function required<T extends Answer>(res: T): Extract<T, { ok: true }> {
	if (res.ok) return res as Extract<T, { ok: true }>;
	throw new CredentialMigrationError(res.code === 'locked' ? 'locked' : 'refused', ('message' in res && res.message) || res.code);
}

async function drop(accountId: string, migrationId: string, kind: CredentialMigrationKind): Promise<void> {
	await keystore.credentialTargetAbandon({ accountId }).catch((err) => console.warn('credential migration: abandon failed', err));
	if (kind === 'recovery_reset') return;
	try {
		await cancelCredentialMigration(accountId, migrationId);
	} catch (err) {
		console.warn('credential migration: cancel failed', err);
	}
	if (kind === 'amk_rotation') replacement.clear(accountId);
	journal.clear(accountId);
}

export async function headState(accountId: string): Promise<SuccessorState> {
	if (!isAuthOrigin) throw new CredentialMigrationError('unavailable', 'the account head is changed on the account origin');
	const state = await successorState(accountId);
	if (!state) throw new CredentialMigrationError('unavailable', 'the account has no published head');
	return state;
}

async function resetHead(run: Run): Promise<SuccessorState | undefined> {
	const { accountId } = run;
	const account = await resend(() => getResetAccountState(run.migrationId, run.grant));
	const opened = await keystore.loadRecoveryKeys(accountKeyArgs(accountId, account.keys));
	const missing = !opened.ok || opened.failed.length > 0 || opened.unverified.length > 0 || (!!account.keys.currentPqVersion && !opened.pqFingerprintHex);
	if (missing) {
		console.warn('credential migration: not every account key opened, the head follows at sign-in');
		return undefined;
	}
	const state = await resetState(accountId, account);
	run.bundles = state?.secretBundles;
	return state ?? undefined;
}

async function stagedBundles(run: Run, head: string | undefined): Promise<StoredBundle[]> {
	if (!head) return [];
	if (run.kind === 'recovery_reset') return committedBundles(parseHeadV2(b64decode(head)), run.bundles ?? []);
	return loadCommittedBundles(run.accountId, head);
}

function startTarget(run: Run) {
	const { accountId, kind, secret } = run;
	if (secret.phrase !== undefined) return keystore.credentialEnrollStart({ accountId, phrase: secret.phrase });
	const { password } = secret;
	if (kind === 'recovery_reset') return keystore.credentialResetStart({ accountId, password });
	return kind === 'srp_to_opaque' ? keystore.credentialUpgradeStart({ accountId, password }) : keystore.credentialTargetStart({ accountId, password });
}

export async function settleHead(accountId: string): Promise<void> {
	await requireAccountHead(accountId);
	if (!isAuthOrigin) return;
	await ensureCurrentHead(accountId);
}

async function stage(run: Run, headRequired: boolean): Promise<void> {
	const { accountId, source, migrationId, grant } = run;
	const start = required(await startTarget(run));
	try {
		const { registrationResponse } = await resend(() => registerMigrationTarget(migrationId, grant, start.registrationRequest));
		const successor = run.kind === 'recovery_reset' ? await resetHead(run) : headRequired ? await headState(accountId) : undefined;
		const { staged } = required(await keystore.credentialTargetStage({ accountId, operationId: start.operationId, registrationResponse, source, ...(successor ? { successor } : {}) }));
		await resend(() => stageCredential(migrationId, grant, staged));
	} finally {
		keystore.opaqueAbandonOperation({ operationId: start.operationId }).catch(() => {});
	}
}

async function targetLogin(run: Run): Promise<CredentialMigrationOutcome> {
	const { accountId, migrationId, grant } = run;
	const start = await keystore.opaqueStartAuth(run.secret);
	try {
		const init = await targetLoginInit(migrationId, grant, start.ke1);
		const finish = required(await keystore.opaqueFinishAuth({ operationId: start.operationId, accountId, ke2: init.ke2 }));
		const res = await targetLoginComplete(migrationId, grant, init.challengeId, finish.ke3);
		if (res.twoFactor) return { status: 'twoFactorRequired', pending: { run, operationId: start.operationId, twoFactor: res.twoFactor } };
		if (!res.targetProof) throw new CredentialMigrationError('refused', 'the target login returned no proof grant');
		await proveAndActivate(run, start.operationId, res.targetProof);
		return { status: 'complete' };
	} catch (err) {
		keystore.opaqueAbandonOperation({ operationId: start.operationId }).catch(() => {});
		throw err;
	}
}

async function proveAndActivate(run: Run, operationId: string, target: TargetProof): Promise<void> {
	const { accountId, source, migrationId, grant } = run;
	if (target.migrationId !== migrationId) throw new CredentialMigrationError('refused', 'the proof grant names another migration');
	run.onStep?.('proving');
	const { staged } = await resend(() => getStagedCredential(migrationId, target.grant));
	const secretBundles = await stagedBundles(run, staged.head);
	const proved = required(await keystore.credentialTargetVerify({ accountId, operationId, source, staged, secretBundles, challenge: target.challenge }));
	await resend(() => proveCredential(migrationId, target.grant, proved.proof, proved.signature));
	run.onStep?.('activating');
	await activate(run, grant);
}

async function rememberAgain(accountId: string): Promise<void> {
	try {
		const { serverHalf } = await getPersistentHalf(accountId);
		await keystore.enrollPersistent({ accountId, serverHalf });
	} catch (err) {
		console.warn('credential migration: this device will ask for the password next time', err);
	}
}

async function adoptMasterKey(accountId: string, migrationId: string): Promise<void> {
	const { accounts } = await keystore.status();
	const remembered = accounts.find((a) => a.accountId === accountId)?.hasPersistent ?? false;
	const committed = await keystore.rotationCommit({ accountId, migrationId });
	if (!committed.ok) {
		console.warn('credential migration: this device did not take the new master key', committed.code);
		await keystore.invalidatePersistedVault({ accountId });
		await keystore.lock({ accountId });
	} else if (!committed.persisted) {
		await keystore.invalidatePersistedVault({ accountId });
	} else if (remembered) {
		await rememberAgain(accountId);
	}
	knownPasskeys.forget(accountId);
	replacement.clear(accountId);
}

async function commit(accountId: string, migrationId: string, kind: CredentialMigrationKind): Promise<void> {
	if (kind === 'passkey_enroll' || kind === 'passkey_remove') {
		await keystore.credentialTargetAbandon({ accountId });
		journal.clear(accountId);
		return;
	}
	if (kind === 'amk_rotation') {
		await adoptMasterKey(accountId, migrationId);
		journal.clear(accountId);
		return;
	}
	const committed = await keystore.credentialTargetCommit({ accountId, migrationId });
	if (!committed.ok && kind !== 'recovery_enroll' && kind !== 'recovery_reset') {
		console.warn('credential migration: this device did not take the new credential', committed.code);
		await keystore.invalidatePersistedVault({ accountId });
	}
	journal.clear(accountId);
}

async function untilClosed(accountId: string, first: CredentialMigration, read: () => Promise<CredentialMigration>): Promise<CredentialMigration> {
	return headPublication.during(accountId, async () => {
		let current = first;
		let failures = 0;
		while (current.state === 'activating') {
			await sleep(POLL_MS);
			try {
				current = await read();
				failures = 0;
			} catch (err) {
				if (!lostResponse(err) && !(err instanceof ApiCallError && err.status === 429)) throw err;
				if (++failures >= POLL_FAILURES) throw new CredentialMigrationError('unknown_outcome', 'activation was not confirmed', { cause: err });
			}
		}
		return current;
	});
}

async function settle(accountId: string, closed: CredentialMigration): Promise<void> {
	if (closed.state === 'active') return commit(accountId, closed.migrationId, closed.kind);
	throw new CredentialMigrationError('closed', `the migration ended as ${closed.closeReason ?? closed.state}`);
}

export async function activate(run: MigrationTicket, grant: string): Promise<void> {
	const { accountId, migrationId } = run;
	const read = () => activateCredential(migrationId, grant);
	let first: CredentialMigration;
	try {
		first = await resend(read);
	} catch (err) {
		if (lostResponse(err)) throw new CredentialMigrationError('unknown_outcome', 'activation was not confirmed', { cause: err });
		throw err;
	}
	const finish = async () => settle(accountId, await untilClosed(accountId, first, read));
	if (run.background && first.state === 'activating') {
		void finish().catch((err) => console.warn('credential migration: activation did not settle', err));
		return;
	}
	await finish();
}

export async function guarded<T>({ accountId, migrationId, kind }: MigrationTicket, work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (err) {
		if (!(err instanceof CredentialMigrationError && err.reason === 'unknown_outcome')) await drop(accountId, migrationId, kind);
		throw err;
	}
}

export function sourceOf(started: CredentialMigrationStarted): SourceCredential {
	return {
		migration: started.migration,
		sourceRecordHash: started.sourceRecordHash,
		sourceWrapperHash: started.sourceWrapperHash,
		removedRecordHash: started.removedRecordHash,
		removedWrapperHash: started.removedWrapperHash,
		removedKitId: started.removedKitId,
		removedPasskeys: started.removedPasskeys
	};
}

async function migrate(options: RunOptions, open: (operationId: string) => Promise<CredentialMigrationStarted>): Promise<CredentialMigrationOutcome> {
	const { accountId, secret } = options;
	options.onStep?.('staging');
	const operationId = crypto.randomUUID();
	const started = await resend(() => open(operationId));
	const { migration } = started;
	const run: Run = {
		accountId,
		kind: migration.kind,
		source: sourceOf(started),
		migrationId: migration.migrationId,
		grant: started.migrationGrant,
		secret,
		background: options.background ?? false,
		onStep: options.onStep
	};
	if (run.kind !== 'recovery_reset') recordMigration(run);
	return guarded(run, async () => {
		await stage(run, started.headRequired);
		return targetLogin(run);
	});
}

async function withoutSecondFactor(work: Promise<CredentialMigrationOutcome>): Promise<void> {
	const outcome = await work;
	if (outcome.status === 'complete') return;
	await abandonCredentialMigration(outcome.pending);
	throw new CredentialMigrationError('refused', 'the target login asked for a second factor');
}

export async function enrollRecovery(accountId: string, kitId: string, phrase: string, onStep?: (step: MigrationStep) => void): Promise<void> {
	await settleHead(accountId);
	await withoutSecondFactor(migrate({ accountId, secret: { phrase }, onStep }, (operationId) => startRecoveryEnrolment(accountId, operationId, kitId)));
}

export interface RecoveryResetOptions {
	accountId: string;
	resetToken: string;
	password: string;
	onStep?: (step: MigrationStep) => void;
}

export async function resetByRecovery({ accountId, resetToken, password, onStep }: RecoveryResetOptions): Promise<void> {
	await withoutSecondFactor(migrate({ accountId, secret: { password }, onStep }, (operationId) => startRecoveryReset(resetToken, operationId)));
}

export async function changePassword({ password, ...options }: PasswordOptions): Promise<CredentialMigrationOutcome> {
	await settleHead(options.accountId);
	return migrate({ ...options, secret: { password } }, (operationId) => startPasswordMigration(options.accountId, operationId));
}

export async function migrateAtLogin({ password, ...options }: PasswordOptions, offer: CredentialMigrationOffer): Promise<CredentialMigrationOutcome> {
	if (offer.kind !== 'srp_to_opaque') await settleHead(options.accountId);
	return migrate({ ...options, secret: { password }, background: true }, (operationId) => startLoginMigration(offer, operationId));
}

export async function completeCredentialMigration(pending: PendingCredentialMigration, target: TargetProof | undefined): Promise<void> {
	await guarded(pending.run, () => {
		if (!target) throw new CredentialMigrationError('refused', 'the second factor returned no proof grant');
		return proveAndActivate(pending.run, pending.operationId, target);
	});
}

export function abandonMigration({ accountId, migrationId, kind }: MigrationTicket): Promise<void> {
	return drop(accountId, migrationId, kind);
}

export async function abandonCredentialMigration(pending: PendingCredentialMigration): Promise<void> {
	keystore.opaqueAbandonOperation({ operationId: pending.operationId }).catch(() => {});
	await drop(pending.run.accountId, pending.run.migrationId, pending.run.kind);
}

export async function resumeCredentialMigration(accountId: string): Promise<{ kind: CredentialMigrationKind; active: boolean } | null> {
	const entry = journal.read(accountId);
	if (!entry) return null;
	const read = () => getCredentialMigration(accountId, entry.migrationId);
	let current: CredentialMigration;
	try {
		current = await resend(read);
	} catch (err) {
		if (!(err instanceof ApiCallError && err.status === 404)) throw err;
		journal.clear(accountId);
		return null;
	}
	current = await untilClosed(accountId, current, read);
	if (current.state === 'active') await commit(accountId, entry.migrationId, entry.kind);
	else await drop(accountId, entry.migrationId, entry.kind);
	return { kind: entry.kind, active: current.state === 'active' };
}

export async function settleReplacement(accountId: string): Promise<boolean> {
	const migrationId = replacement.read(accountId);
	if (!migrationId) return false;
	const read = () => getCredentialMigration(accountId, migrationId);
	const closed = await untilClosed(accountId, await resend(read), read);
	if (closed.state !== 'active') return false;
	await adoptMasterKey(accountId, migrationId);
	return true;
}
