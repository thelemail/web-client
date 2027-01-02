import { ensureConverted } from '$core/auth/product-keys';
import { accountHeadMessage } from '$core/auth/account-head-message';
import { CredentialMigrationError, resumeCredentialMigration } from '$core/auth/credential-migration';
import { PasskeyCannotUnlockError, PasskeyEnrolment, type PasskeyStep } from '$core/auth/passkey-enrolment';
import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
import { webauthnFailure, webauthnFailureMessage } from '$core/auth/webauthn';
import { m } from '$paraglide/messages.js';
import { securityActionError } from './security/errors';

export class PasskeySetup {
	step = $state<PasskeyStep | 'unfit'>('create');
	busy = $state(false);
	error = $state('');
	#enrolment: PasskeyEnrolment | null = null;
	#left = false;

	constructor(
		readonly accountId: string,
		readonly pausedId?: string
	) {}

	async advance(name: string): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		this.error = '';
		try {
			const enrolment = (this.#enrolment ??= await this.#begin());
			if (!enrolment) return;
			enrolment.name = name;
			this.step = await enrolment.advance();
		} catch (err) {
			this.#explain(err);
		} finally {
			this.busy = false;
			if (this.#left) await this.#drop();
		}
	}

	async leave(): Promise<void> {
		this.#left = true;
		if (!this.busy) await this.#drop();
	}

	async #begin(): Promise<PasskeyEnrolment | null> {
		const { accountId } = this;
		if (!(await ensureConverted(accountId))) {
			this.error = m.offline_kit_desc_unavailable();
			return null;
		}
		await resumeCredentialMigration(accountId);
		return new PasskeyEnrolment(accountId, this.pausedId);
	}

	async #drop(): Promise<void> {
		const enrolment = this.#enrolment;
		this.#enrolment = null;
		await enrolment?.abandon();
	}

	#explain(err: unknown): void {
		const failure = webauthnFailure(err);
		if (failure) {
			if (failure !== 'aborted') this.error = webauthnFailureMessage(failure);
			return;
		}
		this.#enrolment = null;
		if (err instanceof PasskeyCannotUnlockError) {
			this.step = 'unfit';
			return;
		}
		this.step = 'create';
		if (isReauthenticationRequired(err)) {
			this.error = m.settings_passkey_err_confirm_needed();
			return;
		}
		console.warn('passkey: setup failed', err);
		const unknown = err instanceof CredentialMigrationError && err.reason === 'unknown_outcome';
		this.error =
			accountHeadMessage(err) ??
			(unknown ? m.settings_passkey_err_unconfirmed() : securityActionError(err, this.pausedId ? m.settings_passkey_resume_failed : m.settings_passkey_err_failed));
	}
}
