import { ApiCallError } from '$core/api/types';
import { m } from '$paraglide/messages.js';
import { advance } from './advance';
import {
	abandonTwoFactorLogin,
	skipCredentialUpgrade,
	submitTwoFactorBackupCode,
	submitTwoFactorTotp,
	submitTwoFactorWebauthn,
	TwoFactorExpiredError,
	TwoFactorRejectedError,
	upgradeSkippable,
	type PendingTwoFactorLogin,
	type PerformLoginOutcome
} from './perform-login';
import { webauthnFailure, webauthnFailureMessage } from './webauthn';

const MAX_FAILURES = 5;

export interface TwoFactorSignInHooks {
	complete: (slot: number) => Promise<void>;
	reset: (message: string | null, leaving: boolean) => void;
	explain: (err: unknown) => string;
}

export class TwoFactorSignIn {
	pending = $state.raw<PendingTwoFactorLogin | null>(null);
	busy = $state(false);
	error = $state<string | null>(null);
	keyNotice = $state<string | null>(null);
	again = $state(false);
	readonly skippable = $derived(this.pending !== null && upgradeSkippable(this.pending));
	#failures = 0;
	#held: PendingTwoFactorLogin | null = null;

	constructor(readonly hooks: TwoFactorSignInHooks) {}

	start(pending: PendingTwoFactorLogin, shown?: () => void): void {
		this.#held = pending;
		this.#clear();
		advance(() => {
			this.pending = pending;
			shown?.();
		});
	}

	totp(code: string): Promise<void> {
		return this.#run((pending) => submitTwoFactorTotp(pending, code));
	}

	backupCode(code: string): Promise<void> {
		return this.#run((pending) => submitTwoFactorBackupCode(pending, code));
	}

	webauthn(): Promise<void> {
		return this.#run(submitTwoFactorWebauthn);
	}

	async cancel(message: string | null = null, leaving = false): Promise<void> {
		const held = this.#held;
		if (held && !leaving && upgradeSkippable(held)) return this.#withoutUpgrade(held);
		this.#held = null;
		if (held) await abandonTwoFactorLogin(held);
		const reset = () => {
			this.pending = null;
			this.#clear();
			this.hooks.reset(message, leaving);
		};
		if (this.pending) advance(reset);
		else reset();
	}

	watch(): (() => void) | undefined {
		const { pending } = this;
		if (!pending) return;
		const expire = () => {
			if (this.busy) expiry = setTimeout(expire, 1000);
			else void this.cancel(m.auth_login_2fa_expired());
		};
		let expiry = setTimeout(expire, Math.max(0, pending.expiresAt - Date.now()));
		const onPageHide = () => void this.cancel(null, true);
		window.addEventListener('pagehide', onPageHide);
		return () => {
			clearTimeout(expiry);
			window.removeEventListener('pagehide', onPageHide);
			if (this.#held === pending) {
				this.#held = null;
				void abandonTwoFactorLogin(pending);
			}
		};
	}

	#clear(): void {
		this.busy = false;
		this.error = null;
		this.keyNotice = null;
		this.again = false;
		this.#failures = 0;
	}

	async #withoutUpgrade(held: PendingTwoFactorLogin): Promise<void> {
		this.#held = null;
		this.busy = true;
		try {
			const outcome = await skipCredentialUpgrade(held);
			if (outcome.status === 'complete') await this.hooks.complete(outcome.result.slot);
		} catch (err) {
			console.error('login failed', err);
			await this.cancel(this.hooks.explain(err));
		}
	}

	async #run(submit: (pending: PendingTwoFactorLogin) => Promise<PerformLoginOutcome>): Promise<void> {
		const { pending } = this;
		if (!pending || this.busy) return;
		if (Date.now() > pending.expiresAt) return this.cancel(m.auth_login_2fa_expired());
		this.busy = true;
		this.error = null;
		this.keyNotice = null;
		try {
			const outcome = await submit(pending);
			if (this.#held === pending) this.#held = null;
			if (outcome.status === 'twoFactorRequired') {
				this.#held = outcome.pending;
				this.pending = outcome.pending;
				this.#clear();
				this.again = true;
				return;
			}
			await this.hooks.complete(outcome.result.slot);
		} catch (err) {
			await this.#failed(err, pending);
		}
	}

	async #failed(err: unknown, pending: PendingTwoFactorLogin): Promise<void> {
		if (err instanceof TwoFactorRejectedError) {
			this.#failures += 1;
			if (this.#failures >= MAX_FAILURES || Date.now() > pending.expiresAt) return this.cancel(m.auth_login_2fa_expired());
			this.error = m.auth_login_2fa_rejected();
			this.busy = false;
			return;
		}
		if (err instanceof TwoFactorExpiredError) return this.cancel(m.auth_login_2fa_expired());
		const failure = webauthnFailure(err);
		if (failure) {
			if (failure !== 'aborted') this.keyNotice = webauthnFailureMessage(failure);
			this.busy = false;
			return;
		}
		console.error('two-factor failed', err);
		if (pending.upgrade && !(err instanceof ApiCallError)) {
			this.#held = null;
			return this.cancel(this.hooks.explain(err));
		}
		this.error = m.auth_login_2fa_failed();
		this.busy = false;
	}
}
