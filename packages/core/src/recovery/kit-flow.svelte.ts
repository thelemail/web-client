import type { RecoveryKitPackage } from '$core/api/recoveryKits';
import { ApiCallError } from '$core/api/types';
import { accountHeadMessage } from '$core/auth/account-head-message';
import { CredentialMigrationError, enrollRecovery, resumeCredentialMigration } from '$core/auth/credential-migration';
import { ensureConverted } from '$core/auth/product-keys';
import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
import { auth } from '$core/stores/session.svelte';
import { m } from '$paraglide/messages.js';
import { readKitFile, saveKitFile } from './kit-file';
import { confirmSavedFile, kitFilename, latestKit, OfflineKitError, prepareKit, storeKit, type PreparedKit } from './offline-kit';
import { PhraseQuiz } from './quiz.svelte';

export interface KitFile {
	stored: RecoveryKitPackage;
	pkg: Uint8Array;
}

function explain(err: unknown, fallback: () => string): string {
	if (err instanceof OfflineKitError) {
		if (err.code === 'locked') return m.settings_ceremony_recovery_err_locked();
		if (err.code === 'older-file') return m.offline_kit_err_older();
		if (err.code === 'other-file' || err.code === 'context') return m.offline_kit_err_other();
	}
	return accountHeadMessage(err) ?? fallback();
}

function offline(err: unknown): boolean {
	return err instanceof TypeError || (err instanceof ApiCallError && err.status === 0);
}

function activationFailure(err: unknown): string {
	const unknown = err instanceof CredentialMigrationError && err.reason === 'unknown_outcome';
	if (offline(unknown ? err.cause : err)) return m.offline_kit_store_failed();
	return unknown ? m.offline_kit_store_unconfirmed() : m.offline_kit_store_unfinished();
}

export class KitFlow {
	kit = $state.raw<PreparedKit | null>(null);
	quiz = $state.raw<PhraseQuiz | null>(null);
	file = $state.raw<KitFile | null>(null);
	saved = $state(false);
	checked = $state(false);
	working = $state(false);
	blocked = $state(false);
	failed = $state(false);
	error = $state('');
	#stored: RecoveryKitPackage | null = null;
	#attempted = false;

	constructor(readonly accountId: string) {}

	async #run(work: () => Promise<boolean>, fallback: (err: unknown) => string): Promise<boolean> {
		if (this.working) return false;
		this.working = true;
		this.error = '';
		this.failed = false;
		try {
			return await work();
		} catch (err) {
			if (isReauthenticationRequired(err)) this.error = m.recovery_start_confirm_needed();
			else {
				console.warn('recovery kit', err);
				this.error = fallback(err);
				this.failed = true;
			}
			return false;
		} finally {
			this.working = false;
		}
	}

	prepare(): Promise<boolean> {
		return this.#run(
			async () => {
				if (this.kit) return true;
				this.blocked = !(await ensureConverted(this.accountId));
				if (this.blocked) return false;
				await resumeCredentialMigration(this.accountId);
				const kit = await prepareKit(this.accountId);
				this.quiz = new PhraseQuiz(kit.words);
				this.kit = kit;
				return true;
			},
			(err) => explain(err, m.offline_kit_create_failed)
		);
	}

	activate(): Promise<boolean> {
		return this.#run(
			async () => {
				const { accountId, kit, quiz } = this;
				if (!kit || !quiz?.correct) return false;
				this.#stored ??= await storeKit(accountId, kit);
				if (!(await this.#alreadyActive())) {
					this.#attempted = true;
					await enrollRecovery(accountId, this.#stored.kitId, kit.words.join(' '));
				}
				auth.markRecoveryEnabled(accountId);
				void auth.loadProfile(accountId);
				this.file = await latestKit(accountId).catch((err) => {
					console.warn('recovery kit: file not loaded', err);
					return null;
				});
				return true;
			},
			(err) => explain(err, () => activationFailure(err))
		);
	}

	forgetWords(): void {
		this.kit = null;
		this.quiz = null;
	}

	async #alreadyActive(): Promise<boolean> {
		if (!this.#attempted) return false;
		const resumed = await resumeCredentialMigration(this.accountId);
		return resumed?.kind === 'recovery_enroll' && resumed.active;
	}

	load(): Promise<boolean> {
		return this.#run(
			async () => {
				this.file = await latestKit(this.accountId);
				return true;
			},
			(err) => explain(err, m.offline_kit_file_failed)
		);
	}

	save(): Promise<boolean> {
		return this.#run(
			async () => {
				if (!this.file) return false;
				await saveKitFile(this.file.pkg, kitFilename(this.file.stored.kitId, this.file.stored.snapshotRevision));
				this.saved = true;
				return true;
			},
			() => m.offline_kit_file_failed()
		);
	}

	check(picked: File): Promise<boolean> {
		return this.#run(
			async () => {
				if (!this.file) return false;
				await confirmSavedFile(this.accountId, this.file.stored, await readKitFile(picked));
				this.checked = true;
				return true;
			},
			(err) => explain(err, err instanceof OfflineKitError ? m.offline_kit_err_damaged : m.offline_kit_err_check)
		);
	}
}
