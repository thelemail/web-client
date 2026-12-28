<script lang="ts">
	import { cryptoPolicyMessage } from '$core/policy/messages';
	import '$core/recovery/phrase.css';
	import { platform } from '$platform';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { passwordReqs } from '$core/auth/password-policy';
	import { untrack } from 'svelte';
	import TextField from '$core/auth/form/TextField.svelte';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import PasswordChecks from '$core/auth/form/PasswordChecks.svelte';
	import WorkSteps from '$core/auth/form/WorkSteps.svelte';
	import {
		completeRecoveryReset,
		discardRecovery,
		RecoveryPhraseError,
		RecoveryResetExpiredError,
		submitRecoveryTwoFactorBackupCode,
		submitRecoveryTwoFactorTotp,
		submitRecoveryTwoFactorWebauthn,
		verifyRecoveryPhrase,
		type PendingTwoFactorRecovery,
		type VerifyRecoveryPhraseResult
	} from '$core/auth/perform-recovery';
	import { TwoFactorExpiredError, TwoFactorRejectedError } from '$core/auth/perform-login';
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

	const workLines = $derived([
		m.auth_recover_work_open(),
		m.auth_recover_work_derive(),
		m.auth_recover_work_rewrap(),
		m.auth_recover_work_retire()
	]);

	type Step = 'phrase' | 'nophrase' | 'twofa' | 'password' | 'working' | 'done';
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

	let words = $state<string[]>(Array(12).fill(''));
	let phraseStatus = $state<'idle' | 'checking' | 'bad'>('idle');
	let phraseError = $state('');
	let inputs: HTMLInputElement[] = $state([]);
	const allFilled = $derived(words.every((w) => w.trim().length > 0));
	const phrase = $derived(words.map((w) => w.trim().toLowerCase()).join(' '));

	let resetToken = $state('');
	let resetTokenExpiresAt = $state(0);
	let opaqueOperationId = $state<string | undefined>(undefined);
	let recoveredAccountId = $state<string | undefined>(undefined);
	let heldOperation: string | undefined;

	function releaseRecovery() {
		const held = heldOperation;
		heldOperation = undefined;
		void discardRecovery(held);
	}

	let pw = $state('');
	let confirm = $state('');
	let workIdx = $state(0);
	let workError = $state('');

	function exitToLogin() {
		void goto('/login');
	}

	function setWord(i: number, v: string) {
		phraseStatus = 'idle';
		const clean = v.toLowerCase().replace(/[^a-z]/g, '');
		words = words.map((w, k) => (k === i ? clean : w));
	}

	function onPhrasePaste(i: number, e: ClipboardEvent) {
		const tokens = (e.clipboardData?.getData('text') ?? '').toLowerCase().match(/[a-z]+/g) ?? [];
		if (tokens.length < 2) return;
		e.preventDefault();
		phraseStatus = 'idle';
		const start = tokens.length === 12 ? 0 : i;
		words = words.map((w, k) => (k >= start && k - start < tokens.length ? tokens[k - start] : w));
		const last = Math.min(11, start + tokens.length - 1);
		inputs[last]?.focus();
	}

	function onPhraseKey(i: number, e: KeyboardEvent) {
		if (e.key === ' ' || (e.key === 'Enter' && i < 11)) {
			e.preventDefault();
			inputs[i + 1]?.focus();
		} else if (e.key === 'Enter' && i === 11 && allFilled) {
			void verifyPhrase();
		} else if (e.key === 'Backspace' && words[i] === '' && i > 0) {
			e.preventDefault();
			inputs[i - 1]?.focus();
		}
	}

	function badWord(w: string): boolean {
		const t = w.trim().toLowerCase();
		return t.length > 0 && !wordlist.includes(t);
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
		if (heldOperation) releaseRecovery();
		try {
			const outcome = await verifyRecoveryPhrase({ email, phrase });
			if (step !== 'phrase') {
				heldOperation =
					outcome.status === 'twoFactorRequired'
						? outcome.pending.opaqueOperationId
						: outcome.result.opaqueOperationId;
				releaseRecovery();
				phraseStatus = 'idle';
				return;
			}
			phraseStatus = 'idle';
			if (outcome.status === 'twoFactorRequired') {
				heldOperation = outcome.pending.opaqueOperationId;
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
		resetToken = res.resetToken;
		resetTokenExpiresAt = res.resetTokenExpiresAt;
		opaqueOperationId = res.opaqueOperationId;
		heldOperation = res.opaqueOperationId;
		recoveredAccountId = res.accountId;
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

	const emailFirst = untrack(() => !emailValid);

	$effect(() => {
		if (step === 'phrase') untrack(() => emailValid && inputs[0]?.focus());
	});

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
			if (heldOperation && step !== 'working') releaseRecovery();
		};
	});

	const allMet = $derived(passwordReqs(pw).every((r) => r.met));
	const matches = $derived(confirm.length > 0 && confirm === pw);
	const mismatch = $derived(confirm.length > 0 && confirm !== pw);
	const confirmBad = $derived(mismatch && !pw.startsWith(confirm));
	const passwordReady = $derived(allMet && matches);

	function startOver() {
		releaseRecovery();
		resetToken = '';
		resetTokenExpiresAt = 0;
		opaqueOperationId = undefined;
		recoveredAccountId = undefined;
		advance(() => {
			words = Array(12).fill('');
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
		try {
			await completeRecoveryReset({
				accountId: recoveredAccountId,
				resetToken,
				newPassword: pw,
				opaqueOperationId,
				onStage: (stage) => {
					if (stage === 'derive') workIdx = 1;
					else if (stage === 'rewrap') workIdx = 2;
					else if (stage === 'submit') workIdx = 3;
				}
			});
			heldOperation = undefined;
			workIdx = workLines.length;
			pw = '';
			confirm = '';
			resetToken = '';
			setTimeout(() => show('done'), 500);
		} catch (err) {
			platform.reportError?.('recover', err);
			workError =
				cryptoPolicyMessage(err) ??
				(err instanceof RecoveryResetExpiredError
					? m.auth_recover_reset_expired()
					: m.auth_recover_reset_failed());
		}
	}
</script>

{#snippet addr(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet passwordLede()}<Rich text={m.auth_recover_password_sub({ email })} tags={{ addr }} />{/snippet}

<svelte:head>
	<title>{m.auth_recover_page_title()}</title>
</svelte:head>

{#if step === 'twofa'}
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
			<div class="phrase-words" role="group" aria-labelledby="rec-phrase-label">
				{#each words as w, i (i)}
					{@const wrong = phraseStatus === 'bad' && badWord(w)}
					<label class="phrase-word" class:bad={wrong}>
						<span class="n">{i + 1}</span>
						<input
							value={w}
							bind:this={inputs[i]}
							spellcheck="false"
							autocomplete="off"
							autocapitalize="none"
							disabled={phraseStatus === 'checking'}
							aria-label={m.auth_s_word_label({ n: i + 1, total: 12 })}
							oninput={(e) => setWord(i, e.currentTarget.value)}
							onpaste={(e) => onPhrasePaste(i, e)}
							onkeydown={(e) => onPhraseKey(i, e)}
							aria-invalid={wrong || undefined}
							aria-describedby="recover-phrase-err"
						/>
					</label>
				{/each}
			</div>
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
{:else if step === 'working'}
	<AuthStep
		title={m.auth_recover_working_title()}
		lede={m.auth_s_recover_working_note()}
		width="wide"
		steps={{ total: totalSteps, current: totalSteps - 1 }}
		gate="half"
	>
		<WorkSteps lines={workLines} at={workIdx} failed={!!workError} />
		{#if workError}
			<FormError>{workError}</FormError>
			<AuthPrimary onclick={startOver}>{m.auth_recover_start_over()}</AuthPrimary>
			<p class="af-row"><Button variant="linkMuted" onclick={exitToLogin}>{m.auth_2fa_back_to_sign_in()}</Button></p>
		{/if}
	</AuthStep>
{:else}
	<AuthStep title={m.auth_recover_done_title()} lede={m.auth_s_recover_done()} width="wide" gate="ajar">
		<Note tone="ok">{m.auth_recover_done_signed_out()}</Note>
		<Note tone="ok">{m.auth_recover_done_phrase_retired()}</Note>
		<AuthPrimary onclick={exitToLogin}>{m.auth_recover_done_sign_in()}</AuthPrimary>
	</AuthStep>
{/if}
