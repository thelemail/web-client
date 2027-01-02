import { getRecoveryKit } from '$core/api/recoveryKits';
import { getTwoFactorStatus } from '$core/api/twofactor';
import { ApiCallError } from '$core/api/types';
import { accountHeadMessage } from '$core/auth/account-head-message';
import { CredentialMigrationError, resumeCredentialMigration, type MigrationStep } from '$core/auth/credential-migration';
import { abandonReplacement, completeReplacement, replaceMasterKey, type PendingReplacement } from '$core/auth/master-key';
import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
import { enrolledMethods } from '$core/auth/two-factor-proof';
import { keystore } from '$core/keystore/keystore-client';
import { PHRASE_WORDS } from '$core/keystore/recoverykit/phrase';
import { KitFlow } from '$core/recovery/kit-flow.svelte';
import { checkWords } from '$core/recovery/offline-kit';
import { PhraseQuiz } from '$core/recovery/quiz.svelte';
import { accountKeys } from '$core/stores/accountKeys.svelte';
import { auth } from '$core/stores/session.svelte';
import { m } from '$paraglide/messages.js';
import { PasswordCheck, TargetFactor } from './ceremonies/password-check.svelte';

export type MasterKeyPhase = 'verify' | 'phrase' | 'confirm' | 'run' | 'twofa' | 'file' | 'done';

const PROGRESS: Record<MigrationStep, number> = { staging: 0, proving: 1, activating: 2 };
const blank = () => Array.from({ length: PHRASE_WORDS }, () => '');

export class MasterKeyFlow {
	phase = $state<MasterKeyPhase>('verify');
	loadFailed = $state(false);
	canKeep = $state(false);
	mode = $state<'keep' | 'new'>('new');
	typed = $state<string[]>(blank());
	typedWrong = $state(false);
	checking = $state(false);
	wordsError = $state('');
	fresh = $state.raw<string[]>([]);
	quiz = $state.raw<PhraseQuiz | null>(null);
	progress = $state(0);
	runError = $state('');
	retryable = $state(true);
	readonly check: PasswordCheck;
	readonly target = new TargetFactor();
	readonly kit: KitFlow;
	readonly typedAll = $derived(this.typed.every((w) => w.length > 0));
	#pending: PendingReplacement | null = null;
	#left = false;

	constructor(readonly accountId: string) {
		this.check = new PasswordCheck(accountId);
		this.kit = new KitFlow(accountId);
	}

	async prepare(): Promise<void> {
		this.loadFailed = false;
		this.check.error = '';
		try {
			const resumed = await resumeCredentialMigration(this.accountId);
			if (resumed?.kind === 'amk_rotation' && resumed.active) {
				await this.#replaced();
				return;
			}
			const [factors, kit, phrase] = await Promise.all([getTwoFactorStatus(this.accountId), getRecoveryKit(this.accountId), keystore.recoveryPhrase()]);
			this.canKeep = !!kit.latest && kit.online && !kit.replaceDue;
			this.mode = this.canKeep ? 'keep' : 'new';
			this.fresh = phrase.split(' ');
			this.quiz = new PhraseQuiz(this.fresh);
			this.check.factor.use(enrolledMethods(factors));
			this.check.prepared = true;
		} catch (err) {
			console.warn('master key: could not prepare', err);
			this.loadFailed = true;
			this.check.error = m.settings_ceremony_password_err_verify_network();
		}
	}

	async verify(withKey = false): Promise<void> {
		if (await this.check.confirm(withKey)) this.phase = 'phrase';
	}

	async confirmWords(): Promise<void> {
		if (this.checking || !this.typedAll) return;
		this.checking = true;
		this.wordsError = '';
		this.typedWrong = false;
		try {
			if (await checkWords(this.accountId, this.typed)) {
				void this.run();
				return;
			}
			this.typedWrong = true;
			this.wordsError = m.settings_master_key_words_wrong();
		} catch (err) {
			console.warn('master key: words not checked', err);
			this.wordsError = m.settings_master_key_words_failed();
		} finally {
			this.checking = false;
		}
	}

	async run(): Promise<void> {
		if (this.mode === 'new' && !this.quiz?.correct) return;
		this.phase = 'run';
		this.runError = '';
		this.progress = 0;
		const phrase = (this.mode === 'keep' ? this.typed : this.fresh).join(' ');
		try {
			const outcome = await replaceMasterKey({
				accountId: this.accountId,
				password: this.check.password,
				phrase,
				onStep: (step) => (this.progress = PROGRESS[step])
			});
			if (outcome.status === 'complete') {
				await this.#replaced();
				return;
			}
			this.#pending = outcome.pending;
			if (this.#left) {
				this.#drop();
				return;
			}
			this.target.open(outcome.pending.twoFactor);
			this.phase = 'twofa';
		} catch (err) {
			this.#fail(err);
		}
	}

	async confirmTarget(withKey = false): Promise<void> {
		const pending = this.#pending;
		if (!pending) return;
		const res = await this.target.confirm(withKey);
		if (!res) return;
		if (res === 'expired') {
			this.#drop();
			this.phase = 'run';
			this.retryable = false;
			this.runError = m.settings_ceremony_password_err_expired();
			return;
		}
		this.#pending = null;
		this.phase = 'run';
		try {
			await completeReplacement(pending, res.targetProof);
			await this.#replaced();
		} catch (err) {
			this.#fail(err);
		}
	}

	restart(): void {
		this.#drop();
		this.check.password = '';
		this.check.error = '';
		this.check.factor.reset();
		this.runError = '';
		this.phase = 'verify';
	}

	leave(): void {
		this.#left = true;
		this.#drop();
		this.#forget();
	}

	async #replaced(): Promise<void> {
		this.#forget();
		this.progress = PROGRESS.activating + 1;
		this.phase = 'file';
		auth.markRecoveryEnabled(this.accountId);
		void auth.loadProfile(this.accountId);
		void accountKeys.load(this.accountId);
		await this.kit.load();
	}

	#forget(): void {
		this.check.password = '';
		this.typed = blank();
		this.fresh = [];
		this.quiz = null;
	}

	#drop(): void {
		const pending = this.#pending;
		this.#pending = null;
		if (pending) void abandonReplacement(pending).catch((err) => console.warn('master key: abandon failed', err));
	}

	#fail(err: unknown): void {
		console.warn('master key: replacement failed', err);
		this.phase = 'run';
		const { message, retryable } = explain(err);
		this.runError = message;
		this.retryable = retryable;
	}
}

function explain(err: unknown): { message: string; retryable: boolean } {
	const head = accountHeadMessage(err);
	if (head) return { message: head, retryable: true };
	if (isReauthenticationRequired(err)) return { message: m.settings_ceremony_password_err_expired(), retryable: false };
	if (err instanceof CredentialMigrationError) {
		if (err.reason === 'locked') return { message: m.settings_ceremony_password_err_locked(), retryable: false };
		if (err.reason === 'unknown_outcome') return { message: m.settings_master_key_err_unknown(), retryable: false };
		if (err.reason === 'closed') return { message: m.settings_master_key_err_busy(), retryable: false };
		return { message: m.settings_master_key_err_rejected(), retryable: false };
	}
	if (err instanceof ApiCallError) {
		if (err.status === 429) return { message: m.settings_ceremony_password_err_rate_limited_then(), retryable: true };
		if (err.status === 422) return { message: m.settings_master_key_err_rejected(), retryable: false };
		if (err.status >= 400 && err.status < 500) return { message: m.settings_master_key_err_busy(), retryable: false };
	}
	return { message: m.settings_ceremony_password_err_update_server(), retryable: true };
}
