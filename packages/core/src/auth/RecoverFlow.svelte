<script lang="ts">
	import { cryptoPolicyMessage } from '$core/policy/messages';
	import { PHRASE_WORDS, SHORT_PHRASE_WORDS } from '$core/keystore/recoverykit/phrase';
	import { Segmented } from '$core/components/ui/segmented';
	import PhraseInput from '$core/recovery/PhraseInput.svelte';
	import { platform } from '$platform';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { passwordReqs } from '$core/auth/password-policy';
	import { onDestroy, untrack } from 'svelte';
	import TextField from '$core/auth/form/TextField.svelte';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import PasswordChecks from '$core/auth/form/PasswordChecks.svelte';
	import WorkSteps from '$core/auth/form/WorkSteps.svelte';
	import {
		completeRecoveryReset,
		discardRecovery,
		RecoveryOutcomeUnknownError,
		RecoveryPhraseError,
		RecoveryResetExpiredError,
		submitRecoveryTwoFactorBackupCode,
		submitRecoveryTwoFactorTotp,
		submitRecoveryTwoFactorWebauthn,
		verifyRecoveryPhrase,
		type PendingTwoFactorRecovery,
		type VerifyRecoveryPhraseOutcome,
		type VerifyRecoveryPhraseResult
	} from '$core/auth/perform-recovery';
	import { performLogin, TwoFactorExpiredError, TwoFactorRejectedError } from '$core/auth/perform-login';
	import { TwoFactorSignIn } from '$core/auth/two-factor-sign-in.svelte';
	import { loginIdentifier } from '$core/auth/login-identifier';
	import { clearRecoveryDeferral } from '$core/recovery/deferral';
	import { markPasswordReset } from '$core/recovery/reset-notice';
	import { accounts } from '$core/stores/accounts.svelte';
	import TwoFactorChallenge from '$core/auth/TwoFactorChallenge.svelte';
	import { webauthnFailure, webauthnFailureMessage } from '$core/auth/webauthn';
	import { validateMnemonic } from '@scure/bip39';
	import { wordlist } from '@scure/bip39/wordlists/english.js';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import Status from '$core/auth/form/Status.svelte';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	let { afterReset }: { afterReset: (slot: number) => Promise<unknown> } = $props();

	const workLines = $derived([
		m.auth_recover_work_open(),
		m.auth_recover_work_derive(),
		m.auth_recover_work_rewrap(),
		m.auth_recover_work_retire(),
		m.auth_recover_work_sign_in()
	]);

	type Step = 'phrase' | 'nophrase' | 'twofa' | 'password' | 'working';
	let step = $state<Step>('phrase');

	function show(next: Step) {
		advance(() => (step = next));
	}

	let pendingTwoFactor = $state.raw<PendingTwoFactorRecovery | null>(null);
	let twoFaBusy = $state(false);
	let twoFaError = $state<string | null>(null);
	let twoFaKeyNotice = $state<string | null>(null);
	let twoFaFailures = $state(0);
	let withTwoFactor = $state(false);
	const totalSteps = $derived(withTwoFactor ? 4 : 3);

	let email = $state(page.url.searchParams.get('email') ?? '');
	const emailValid = $derived(/\S+@\S+\.\S+/.test(email));

	const blank = (length: number) => Array<string>(length).fill('');
	const lengths = [PHRASE_WORDS, SHORT_PHRASE_WORDS];
	const lengthOptions = $derived(lengths.map((n) => ({ value: String(n), label: m.auth_recover_word_count({ count: n }) })));
	let words = $state<string[]>(blank(PHRASE_WORDS));
	let phraseStatus = $state<'idle' | 'checking' | 'bad'>('idle');
	let phraseError = $state('');
	const allFilled = $derived(words.every((w) => w.trim().length > 0));
	const phrase = $derived(words.map((w) => w.trim().toLowerCase()).join(' '));

	let recovered = $state.raw<VerifyRecoveryPhraseResult | null>(null);
	let held: { operationId?: string } | null = null;

	function hold(outcome: VerifyRecoveryPhraseOutcome) {
		held = { operationId: outcome.status === 'twoFactorRequired' ? outcome.pending.opaque?.operationId : undefined };
	}

	function releaseRecovery() {
		const operationId = held?.operationId;
		held = null;
		void discardRecovery(operationId);
	}

	function resize(length: string) {
		const kept = words.slice(0, Number(length));
		words = [...kept, ...blank(Number(length) - kept.length)];
		phraseStatus = 'idle';
	}

	let pw = $state('');
	let confirm = $state('');
	let workIdx = $state(0);
	let workError = $state('');
	let sealed = $state(false);
	const signIn = new AbortController();
	const signInFactor = new TwoFactorSignIn({
		complete: signedIn,
		reset: (_, leaving) => {
			if (leaving) window.addEventListener('pageshow', toSignIn, { once: true });
			else toSignIn();
		},
		explain: () => ''
	});
	$effect(() => signInFactor.watch());

	onDestroy(() => {
		signIn.abort();
		window.removeEventListener('pageshow', toSignIn);
		clearPasswords();
	});

	function clearPasswords() {
		pw = '';
		confirm = '';
	}

	function toSignIn() {
		void goto(`/login?${new URLSearchParams({ hint: loginIdentifier(email), reset: '1' })}`);
	}

	function exitToLogin() {
		void goto('/login');
	}

	async function verifyPhrase() {
		if (!emailValid || !allFilled || phraseStatus === 'checking') return;
		if (!validateMnemonic(phrase, wordlist)) {
			phraseStatus = 'bad';
			phraseError = m.auth_s_recover_phrase_invalid();
			return;
		}
		phraseStatus = 'checking';
		phraseError = '';
		if (held) releaseRecovery();
		try {
			const outcome = await verifyRecoveryPhrase({ email, phrase });
			hold(outcome);
			if (step !== 'phrase') {
				releaseRecovery();
				phraseStatus = 'idle';
				return;
			}
			phraseStatus = 'idle';
			if (outcome.status === 'twoFactorRequired') {
				twoFaError = null;
				twoFaKeyNotice = null;
				twoFaFailures = 0;
				advance(() => {
					pendingTwoFactor = outcome.pending;
					withTwoFactor = true;
					step = 'twofa';
				});
				return;
			}
			applyRecoveryResult(outcome.result);
		} catch (err) {
			if (step !== 'phrase') {
				phraseStatus = 'idle';
				return;
			}
			phraseStatus = 'bad';
			phraseError =
				err instanceof RecoveryPhraseError
					? m.auth_recover_phrase_wrong()
					: m.auth_recover_phrase_server_error();
		}
	}

	function applyRecoveryResult(res: VerifyRecoveryPhraseResult) {
		recovered = res;
		held = {};
		advance(() => {
			pendingTwoFactor = null;
			step = 'password';
		});
	}

	function resetToPhraseStep(message: string) {
		releaseRecovery();
		advance(() => {
			pendingTwoFactor = null;
			twoFaBusy = false;
			twoFaError = null;
			twoFaKeyNotice = null;
			twoFaFailures = 0;
			phraseStatus = message ? 'bad' : 'idle';
			phraseError = message;
			step = 'phrase';
		});
	}

	async function runRecoveryTwoFactor(
		fn: (pending: PendingTwoFactorRecovery) => Promise<VerifyRecoveryPhraseResult>
	) {
		const pending = pendingTwoFactor;
		if (!pending || twoFaBusy) return;
		if (Date.now() > pending.expiresAt) {
			resetToPhraseStep(m.auth_recover_2fa_expired());
			return;
		}
		twoFaBusy = true;
		twoFaError = null;
		twoFaKeyNotice = null;
		try {
			const res = await fn(pending);
			twoFaBusy = false;
			applyRecoveryResult(res);
		} catch (err) {
			if (err instanceof TwoFactorRejectedError) {
				twoFaFailures += 1;
				if (twoFaFailures >= 5 || Date.now() > pending.expiresAt) {
					resetToPhraseStep(m.auth_recover_2fa_expired());
					return;
				}
				twoFaError = m.auth_login_2fa_rejected();
				twoFaBusy = false;
				return;
			}
			if (err instanceof TwoFactorExpiredError) {
				resetToPhraseStep(m.auth_recover_2fa_expired());
				return;
			}
			const failure = webauthnFailure(err);
			if (failure) {
				if (failure !== 'aborted') twoFaKeyNotice = webauthnFailureMessage(failure);
				twoFaBusy = false;
				return;
			}
			console.error('recovery two-factor failed', err);
			twoFaError = m.auth_login_2fa_failed();
			twoFaBusy = false;
		}
	}

	const emailFirst = $derived.by(() => step === 'phrase' && untrack(() => !emailValid));

	$effect(() => {
		const pending = pendingTwoFactor;
		if (!pending) return;
		const expire = () => {
			if (twoFaBusy) expiry = setTimeout(expire, 1000);
			else resetToPhraseStep(m.auth_recover_2fa_expired());
		};
		let expiry = setTimeout(expire, Math.max(0, pending.expiresAt - Date.now()));
		return () => clearTimeout(expiry);
	});

	$effect(() => {
		const onPageHide = () => {
			if (step === 'twofa') resetToPhraseStep('');
			else if (step === 'password') startOver();
		};
		window.addEventListener('pagehide', onPageHide);
		return () => {
			window.removeEventListener('pagehide', onPageHide);
			if (held && step !== 'working') releaseRecovery();
		};
	});

	const allMet = $derived(passwordReqs(pw).every((r) => r.met));
	const matches = $derived(confirm.length > 0 && confirm === pw);
	const mismatch = $derived(confirm.length > 0 && confirm !== pw);
	const confirmBad = $derived(mismatch && !pw.startsWith(confirm));
	const passwordReady = $derived(allMet && matches);

	function startOver() {
		releaseRecovery();
		recovered = null;
		advance(() => {
			words = blank(words.length);
			pw = '';
			confirm = '';
			workError = '';
			workIdx = 0;
			phraseStatus = 'idle';
			phraseError = '';
			step = 'phrase';
		});
	}

	function startRekey() {
		if (!passwordReady || step === 'working') return;
		workIdx = 1;
		workError = '';
		show('working');
		void runReset();
	}

	async function runReset() {
		if (!recovered) return;
		const { accountId } = recovered;
		try {
			await completeRecoveryReset({
				recovery: recovered,
				newPassword: pw,
				onStage: (stage) => {
					if (stage === 'derive') workIdx = 1;
					else if (stage === 'rewrap') workIdx = 2;
					else if (stage === 'submit') workIdx = 3;
				}
			});
			held = null;
			recovered = null;
		} catch (err) {
			platform.reportError?.('recover', err);
			workError =
				cryptoPolicyMessage(err) ??
				(err instanceof RecoveryResetExpiredError
					? m.auth_recover_reset_expired()
					: err instanceof RecoveryOutcomeUnknownError
						? m.auth_recover_reset_unknown()
						: m.auth_recover_reset_failed());
			return;
		}
		markPasswordReset(accountId ?? '');
		workIdx = workLines.length - 1;
		await signInAgain();
	}

	async function signInAgain() {
		try {
			const outcome = await performLogin({ email: loginIdentifier(email), password: pw, signal: signIn.signal }).finally(clearPasswords);
			if (outcome.status === 'twoFactorRequired') signInFactor.start(outcome.pending);
			else await signedIn(outcome.result.slot);
		} catch (err) {
			if (signIn.signal.aborted) return;
			console.warn('recovery: sign-in after the reset failed', err);
			toSignIn();
		}
	}

	async function signedIn(slot: number) {
		const accountId = accounts.bySlot(slot)?.accountId;
		if (accountId) {
			markPasswordReset(accountId);
			clearRecoveryDeferral(accountId);
		}
		sealed = true;
		workIdx = workLines.length;
		await afterReset(slot).catch((err) => {
			console.warn('recovery: the new words did not open', err);
			toSignIn();
		});
	}
</script>

{#snippet addr(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet passwordLede()}<Rich text={m.auth_recover_password_sub({ email })} tags={{ addr }} />{/snippet}

<svelte:head>
	<title>{m.auth_recover_page_title()}</title>
</svelte:head>

{#if signInFactor.pending}
	{@const pending = signInFactor.pending}
	{#key pending.pendingToken}
		<TwoFactorChallenge
			email={pending.email}
			methods={pending.methods}
			busy={signInFactor.busy}
			{sealed}
			sealedLabel={m.auth_recover_signed_in()}
			error={signInFactor.error}
			keyNotice={signInFactor.keyNotice}
			steps={{ total: totalSteps, current: totalSteps - 1 }}
			backLabel={signInFactor.skippable ? m.auth_family_invite_not_now() : undefined}
			onTotp={(code) => signInFactor.totp(code)}
			onBackupCode={(code) => signInFactor.backupCode(code)}
			onWebauthn={() => signInFactor.webauthn()}
			onBack={() => signInFactor.cancel()}
		>
			{#snippet lede()}{pending.methods.includes('totp') ? m.auth_recover_sign_in_2fa() : m.auth_recover_sign_in_key()}{/snippet}
		</TwoFactorChallenge>
	{/key}
{:else if step === 'twofa'}
	{#if pendingTwoFactor}
		<TwoFactorChallenge
			{email}
			methods={pendingTwoFactor.methods}
			busy={twoFaBusy}
			error={twoFaError}
			keyNotice={twoFaKeyNotice}
			steps={{ total: totalSteps, current: 1 }}
			backLabel={m.common_back()}
			onTotp={(code) => runRecoveryTwoFactor((p) => submitRecoveryTwoFactorTotp(p, code))}
			onBackupCode={(code) => runRecoveryTwoFactor((p) => submitRecoveryTwoFactorBackupCode(p, code))}
			onWebauthn={() => runRecoveryTwoFactor((p) => submitRecoveryTwoFactorWebauthn(p))}
			onBack={() => resetToPhraseStep('')}
		>
			{#snippet lede()}{m.auth_recover_2fa_lede()}{/snippet}
		</TwoFactorChallenge>
	{/if}
{:else if step === 'phrase'}
	<AuthStep
		title={m.auth_recover_title()}
		lede={m.auth_recover_sub()}
		width="wide"
		compact
		steps={{ total: totalSteps, current: 0 }}
		gate="closed"
		headerSwitch
		onsubmit={verifyPhrase}
	>
		<TextField
			id="rec-email"
			bind:value={email}
			type="email"
			label={m.common_email_address()}
			placeholder="you@yourdomain.com"
			mono
			autocomplete="username"
			disabled={phraseStatus === 'checking'}
			focus={emailFirst}
			normalize={(raw) => raw.trim()}
		/>
		<div class="field">
			<div class="lab"><span class="lbl" id="rec-phrase-label">{m.auth_recover_phrase_label()}</span></div>
			<Segmented
				value={String(words.length)}
				options={lengthOptions}
				onValueChange={resize}
				disabled={phraseStatus === 'checking'}
				block
				aria-label={m.auth_recover_word_count_label()}
			/>
			<PhraseInput
				bind:words
				{lengths}
				bad={phraseStatus === 'bad'}
				disabled={phraseStatus === 'checking'}
				focus={!emailFirst}
				labelledby="rec-phrase-label"
				describedby="recover-phrase-err"
				oninput={() => (phraseStatus = 'idle')}
				onsubmit={verifyPhrase}
			/>
			<Status id="recover-phrase-err" tone={phraseStatus === 'bad' ? 'bad' : 'hint'} reserve="tall">
				{phraseStatus === 'bad' ? phraseError : m.auth_recover_phrase_tip()}
			</Status>
		</div>
		<AuthPrimary type="submit" disabled={!emailValid || !allFilled} busy={phraseStatus === 'checking'} busyLabel={m.auth_recover_phrase_checking()}>
			{m.auth_recover_phrase_unlock()}
		</AuthPrimary>
		<p class="af-row">
			<Button variant="linkMuted" disabled={phraseStatus === 'checking'} onclick={() => show('nophrase')}>{m.auth_recover_no_phrase()}</Button>
		</p>
	</AuthStep>
{:else if step === 'nophrase'}
	<AuthStep title={m.auth_recover_nophrase_title()} lede={m.auth_s_recover_nophrase()} width="wide" gate="closed" headerSwitch>
		<dl class="af-tips">
			<div><dt>{m.auth_recover_way_device_title()}</dt><dd>{m.auth_recover_way_device_body()}</dd></div>
			<div><dt>{m.auth_recover_way_retry_title()}</dt><dd>{m.auth_recover_way_retry_body()}</dd></div>
			<div><dt>{m.auth_recover_way_reset_title()}</dt><dd>{m.auth_recover_way_reset_body()}</dd></div>
		</dl>
		<AuthPrimary onclick={() => show('phrase')}>{m.auth_recover_look_for_phrase()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" href="/offline-kit">{m.offline_kit_open_title()}</Button></p>
	</AuthStep>
{:else if step === 'password'}
	<AuthStep
		title={m.auth_recover_password_title()}
		lede={passwordLede}
		width="wide"
		steps={{ total: totalSteps, current: totalSteps - 2 }}
		gate="half"
		headerSwitch
		onsubmit={startRekey}
	>
		<input class="af-hidden-user" type="email" value={email} autocomplete="username" readonly tabindex="-1" aria-hidden="true" />
		<div class="field">
			<PasswordField id="rec-password" label={m.auth_recover_new_password_label()} bind:value={pw} autocomplete="new-password" focus />
			<PasswordChecks {pw} />
		</div>
		<div class="field">
			<PasswordField
				id="rec-confirm"
				label={m.auth_recover_confirm_label()}
				bind:value={confirm}
				autocomplete="new-password"
				invalid={confirmBad}
				describedby="recover-confirm-msg"
			/>
			<Status id="recover-confirm-msg" tone={confirmBad ? 'bad' : matches ? 'ok' : 'hint'}>
				{confirmBad ? m.auth_register_passwords_mismatch() : matches ? m.auth_register_passwords_match() : m.auth_s_confirm_hint()}
			</Status>
		</div>
		<Note>{m.auth_s_recover_rewrap_note()}</Note>
		<AuthPrimary type="submit" disabled={!passwordReady}>{m.auth_recover_reset_password()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" onclick={() => show('phrase')}>{m.common_back()}</Button></p>
	</AuthStep>
{:else}
	<AuthStep
		title={m.auth_recover_working_title()}
		lede={m.auth_s_recover_working_note()}
		width="wide"
		steps={{ total: totalSteps, current: totalSteps - 1 }}
		gate={sealed ? 'open' : 'half'}
	>
		<WorkSteps lines={workLines} at={workIdx} failed={!!workError} />
		{#if workError}
			<FormError>{workError}</FormError>
			<AuthPrimary onclick={startOver}>{m.auth_recover_start_over()}</AuthPrimary>
			<p class="af-row"><Button variant="linkMuted" onclick={exitToLogin}>{m.auth_2fa_back_to_sign_in()}</Button></p>
		{/if}
	</AuthStep>
{/if}
