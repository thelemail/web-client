import { getPasskeyStatus } from '$core/api/passkeys';
import { ApiCallError } from '$core/api/types';
import { isAuthOrigin } from '$core/products';
import { m } from '$paraglide/messages.js';
import { advance } from './advance';
import { knownPasskeys } from './known-passkeys';
import type { PasskeyLoginInput, PasskeyLoginOutcome, PendingPasskeyLogin } from './passkey-login';
import { PasskeyUnlockError } from './passkey-unlock-error';
import { webauthnFailure, webauthnFailureMessage, webauthnSupported } from './webauthn';

const flow = () => import('./passkey-login');

export class PasskeySignIn {
	available = $state(false);
	busy = $state(false);
	error = $state<string | null>(null);
	offerOther = $state(false);
	pending = $state.raw<PendingPasskeyLogin | null>(null);
	#attempt: AbortController | null = null;

	constructor(readonly explain: (err: unknown) => string) {}

	async load(): Promise<void> {
		if (!isAuthOrigin || !webauthnSupported()) return;
		try {
			const { available } = await getPasskeyStatus();
			if (available) await flow();
			this.available = available;
		} catch (err) {
			console.warn('passkey sign-in: status not loaded', err);
		}
	}

	start(input: Omit<PasskeyLoginInput, 'signal'>): Promise<number | null> {
		const known = !input.anyPasskey && knownPasskeys.evaluations(input.accountId).length > 0;
		return this.#run(
			async (signal) => (await flow()).signInWithPasskey({ ...input, signal }),
			() => (this.offerOther = known)
		);
	}

	confirm(): Promise<number | null> {
		const { pending } = this;
		if (!pending) return Promise.resolve(null);
		return this.#run(
			async () => (await flow()).confirmPasskeyLogin(pending),
			(err) => {
				if (!webauthnFailure(err)) advance(() => (this.pending = null));
			}
		);
	}

	abandon(): void {
		const { pending } = this;
		if (!pending || this.busy) return;
		advance(() => {
			this.pending = null;
			this.error = null;
		});
		void this.#abandon(pending);
	}

	leave(): void {
		this.#attempt?.abort();
		this.#attempt = null;
		const { pending } = this;
		this.pending = null;
		if (pending) void this.#abandon(pending);
	}

	clearError(): void {
		this.error = null;
		this.offerOther = false;
	}

	async #run(work: (signal: AbortSignal) => Promise<PasskeyLoginOutcome>, failed: (err: unknown) => void): Promise<number | null> {
		if (this.busy) return null;
		const attempt = new AbortController();
		this.#attempt = attempt;
		this.busy = true;
		this.clearError();
		try {
			const outcome = await work(attempt.signal);
			if (attempt.signal.aborted) {
				if (outcome.status === 'confirmRequired') await this.#abandon(outcome.pending);
				return null;
			}
			if (outcome.status === 'complete') return outcome.slot;
			advance(() => (this.pending = outcome.pending));
			return null;
		} catch (err) {
			if (attempt.signal.aborted) return null;
			this.error = this.#message(err);
			failed(err);
			return null;
		} finally {
			if (this.#attempt === attempt) this.#attempt = null;
			this.busy = false;
		}
	}

	async #abandon(pending: PendingPasskeyLogin): Promise<void> {
		await (await flow()).abandonPasskeyLogin(pending);
	}

	#message(err: unknown): string | null {
		const failure = webauthnFailure(err);
		if (failure) return failure === 'aborted' ? null : webauthnFailureMessage(failure);
		console.error('passkey sign-in failed', err);
		if (err instanceof PasskeyUnlockError) return m.auth_passkey_cannot_open();
		if (err instanceof ApiCallError && err.status === 401) return m.auth_passkey_rejected();
		return this.explain(err);
	}
}
