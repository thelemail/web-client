import { init2faWebauthn, verify2faBackupCode, verify2faTotp, verify2faWebauthn } from '$core/api/twofactor';
import { ApiCallError, type TwoFactorMethod, type TwoFactorPending, type TwoFactorVerifyResponse } from '$core/api/types';
import { sessionStepUp } from '$core/auth/session-step-up';
import { codeProof, webauthnProof } from '$core/auth/two-factor-proof';
import { getAssertion, webauthnFailure, webauthnFailureMessage, webauthnSupported } from '$core/auth/webauthn';
import { auth } from '$core/stores/session.svelte';
import { m } from '$paraglide/messages.js';

export class SecondFactor {
	methods = $state<TwoFactorMethod[]>([]);
	mode = $state<'totp' | 'backup'>('totp');
	code = $state('');
	readonly totp = $derived(this.methods.includes('totp'));
	readonly backup = $derived(this.methods.includes('backupCode'));
	readonly webauthn = $derived(this.methods.includes('webauthn') && webauthnSupported());
	readonly required = $derived(this.totp || this.methods.includes('webauthn'));
	readonly ready = $derived(this.mode === 'totp' ? /^\d{6}$/.test(this.code) : this.code.trim().length > 0);

	use(methods: TwoFactorMethod[]): void {
		this.methods = methods;
		this.reset();
	}

	reset(): void {
		this.code = '';
		this.mode = this.totp ? 'totp' : 'backup';
	}
}

export class PasswordCheck {
	password = $state('');
	busy = $state(false);
	error = $state('');
	prepared = $state(false);
	readonly factor = new SecondFactor();
	readonly ready = $derived(this.prepared && this.password.length > 0 && (!this.factor.required || this.factor.ready));

	constructor(readonly accountId: string) {}

	async confirm(withKey = false): Promise<boolean> {
		const { accountId, factor } = this;
		if (this.busy || !this.prepared || this.password.length === 0 || (!withKey && !this.ready)) return false;
		this.busy = true;
		this.error = '';
		try {
			const proof = () => (withKey ? webauthnProof(accountId) : Promise.resolve(factor.required ? codeProof(factor.mode, factor.code) : null));
			const res = await sessionStepUp({ accountId, password: this.password, proof });
			if (!res.ok) {
				this.error = res.reason === 'scheme' ? m.settings_ceremony_twofa_err_upgrade() : m.settings_ceremony_password_err_incorrect();
				return false;
			}
			await auth.adoptRotatedSession(res.session);
			factor.reset();
			return true;
		} catch (err) {
			this.error = this.#explain(err);
			return false;
		} finally {
			this.busy = false;
		}
	}

	#explain(err: unknown): string {
		const failure = webauthnFailure(err);
		if (failure) return failure === 'aborted' ? '' : webauthnFailureMessage(failure);
		console.warn('password check: failed', err);
		if (err instanceof ApiCallError && err.status === 401) {
			this.factor.code = '';
			return this.factor.required ? m.settings_ceremony_twofa_err_not_verified() : m.settings_ceremony_password_err_incorrect();
		}
		if (err instanceof ApiCallError && err.status === 429) return m.settings_ceremony_password_err_rate_limited();
		return m.settings_ceremony_password_err_verify_network();
	}
}

export class TargetFactor {
	busy = $state(false);
	error = $state('');
	readonly factor = new SecondFactor();
	#pendingToken = '';
	#expiresAt = 0;

	open({ pendingToken, expiresInSeconds, methods }: TwoFactorPending): void {
		this.#pendingToken = pendingToken;
		this.#expiresAt = Date.now() + expiresInSeconds * 1000;
		this.error = '';
		this.factor.use(methods);
	}

	async confirm(withKey = false): Promise<TwoFactorVerifyResponse | 'expired' | null> {
		if (this.busy || (!withKey && !this.factor.ready)) return null;
		if (Date.now() > this.#expiresAt) return 'expired';
		this.busy = true;
		this.error = '';
		try {
			return await this.#verify(withKey);
		} catch (err) {
			const failure = webauthnFailure(err);
			if (failure) {
				if (failure !== 'aborted') this.error = webauthnFailureMessage(failure);
				return null;
			}
			console.warn('second factor: failed', err);
			if (err instanceof ApiCallError && (err.status === 404 || err.status === 410)) return 'expired';
			this.factor.code = '';
			this.error = err instanceof ApiCallError && err.status === 401 ? m.settings_ceremony_password_err_twofa_failed() : m.common_something_went_wrong();
			return null;
		} finally {
			this.busy = false;
		}
	}

	async #verify(withKey: boolean): Promise<TwoFactorVerifyResponse> {
		const pendingToken = this.#pendingToken;
		if (withKey) return verify2faWebauthn({ pendingToken, credential: await getAssertion(await init2faWebauthn({ pendingToken })) });
		const code = this.factor.code.trim();
		return this.factor.mode === 'totp' ? verify2faTotp({ pendingToken, code }) : verify2faBackupCode({ pendingToken, code });
	}
}
