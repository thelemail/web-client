<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import TextField from '$core/auth/form/TextField.svelte';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import AccountSwitch from '$core/auth/AccountSwitch.svelte';
	import AddressRow from '$core/auth/AddressRow.svelte';
	import { currentStage } from '$core/auth/stage.svelte';
	import { advance } from '$core/auth/advance';
	import { ApiCallError } from '$core/api/types';
	import {
		abandonTwoFactorLogin,
		performLogin,
		skipCredentialUpgrade,
		submitTwoFactorBackupCode,
		submitTwoFactorTotp,
		submitTwoFactorWebauthn,
		TwoFactorExpiredError,
		TwoFactorRejectedError,
		upgradeSkippable,
		type PendingTwoFactorLogin,
		type PerformLoginOutcome
	} from '$core/auth/perform-login';
	import TwoFactorChallenge from '$core/auth/TwoFactorChallenge.svelte';
	import { unfold } from '$core/auth/form/unfold';
	import { webauthnFailure, webauthnFailureMessage } from '$core/auth/webauthn';
	import { isLoginIdentifier, loginIdentifier } from '$core/auth/login-identifier';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	let {
		afterSignIn,
		intercept
	}: { afterSignIn: (slot: number) => Promise<unknown>; intercept?: (identifier: string) => Promise<boolean> } = $props();

	const addMode = $derived(page.url.searchParams.get('addAccount') === '1');
	const targetSlot = $derived(page.url.searchParams.get('slot'));
	const hintEmail = $derived(page.url.searchParams.get('hint'));
	const resumeEmail = $derived.by(() => {
		const s = targetSlot ? Number(targetSlot) : null;
		if (s !== null && !Number.isNaN(s)) return accounts.bySlot(s)?.email ?? null;
		return !addMode && hintEmail && isLoginIdentifier(hintEmail) ? hintEmail : null;
	});
	const initialEmail = $derived(addMode ? '' : (auth.email ?? ''));

	let step = $state<'identify' | 'password'>('identify');
	let email = $state('');
	let identifier = $state('');
	let identifyError = $state<string | null>(null);
	let touched = false;
	let pw = $state('');
	let busy = $state(false);
	let sealed = $state(false);
	let verifying = $state(false);
	let loginError = $state<string | null>(null);
	let rememberMe = $state(false);
	let pendingTwoFactor = $state.raw<PendingTwoFactorLogin | null>(null);
	let twoFaBusy = $state(false);
	let twoFaError = $state<string | null>(null);
	let twoFaKeyNotice = $state<string | null>(null);
	let twoFaFailures = $state(0);
	let twoFaAgain = $state(false);
	let heldTwoFactor: PendingTwoFactorLogin | null = null;
	let attempt: AbortController | null = null;

	$effect(() => {
		const resume = resumeEmail;
		const next = initialEmail;
		untrack(() => {
			if (touched || busy || pendingTwoFactor) return;
			if (resume) {
				email = resume;
				identifier = loginIdentifier(resume);
				step = 'password';
			} else if (step === 'identify') {
				email = next;
			}
		});
	});

	$effect(() => () => {
		attempt?.abort();
		attempt = null;
	});

	const canSignIn = $derived(isLoginIdentifier(identifier) && pw.length >= 1);
	const unlocking = $derived(!addMode && !!resumeEmail && identifier === loginIdentifier(resumeEmail));
	const heading = $derived(
		addMode ? m.auth_login_add_title() : unlocking && step === 'password' ? m.auth_login_unlock_title() : m.auth_login_title()
	);
	const lede = $derived(
		addMode ? m.auth_s_add_note() : unlocking && step === 'password' ? m.auth_login_unlock_sub() : m.auth_login_sub()
	);

	const stage = currentStage();
	$effect.pre(() => {
		if (stage) stage.signingIn = busy || sealed;
	});

	function continueToPassword() {
		touched = true;
		if (!isLoginIdentifier(email)) {
			identifyError = m.auth_login_email_invalid();
			return;
		}
		identifyError = null;
		identifier = loginIdentifier(email);
		email = identifier;
		loginError = null;
		if (intercept) {
			void intercept(identifier)
				.catch(() => false)
				.then((handled) => {
					if (!handled && identifier === loginIdentifier(email)) advance(() => (step = 'password'));
				});
			return;
		}
		advance(() => (step = 'password'));
	}

	async function changeEmail() {
		if (busy) return;
		touched = true;
		attempt?.abort();
		attempt = null;
		pw = '';
		await resetToPasswordStep(null);
		identifyError = null;
		advance(() => (step = 'identify'));
	}

	onDestroy(() => {
		pw = '';
	});

	async function navigateAfterLogin(slot: number) {
		sealed = true;
		try {
			await afterSignIn(slot);
		} catch (err) {
			sealed = false;
			throw err;
		}
	}

	function loginErrorMessage(err: unknown): string {
		if (err instanceof ApiCallError) {
			if (err.status === 401) return m.auth_login_wrong_credentials();
			if (err.envelope?.error.code === 'auth_origin_unavailable') {
				return m.auth_login_origin_unavailable();
			}
			if (err.status === 429) return m.auth_login_rate_limited();
			if (err.status === 503) return m.auth_login_busy();
			if (err.status === 422 && err.envelope?.error.code.startsWith('proof_')) return m.auth_proof_failed();
			return m.auth_login_failed_http({ status: err.status });
		}
		return err instanceof Error ? err.message : m.auth_login_failed();
	}

	async function submit() {
		if (!canSignIn || busy) return;
		const current = new AbortController();
		attempt = current;
		busy = true;
		loginError = null;
		const password = pw;
		try {
			const outcome = await performLogin({
				email: identifier,
				password,
				rememberMe,
				signal: current.signal,
				onVerifying: (active) => {
					if (attempt === current) verifying = active;
				}
			});
			if (attempt !== current) {
				if (outcome.status === 'twoFactorRequired') await abandonTwoFactorLogin(outcome.pending);
				return;
			}
			if (outcome.status === 'twoFactorRequired') {
				pw = '';
				heldTwoFactor = outcome.pending;
				twoFaError = null;
				twoFaKeyNotice = null;
				twoFaFailures = 0;
				advance(() => {
					pendingTwoFactor = outcome.pending;
					busy = false;
				});
				return;
			}
			await navigateAfterLogin(outcome.result.slot);
			if (attempt === current) busy = false;
		} catch (err) {
			if (attempt !== current) return;
			console.error('login failed', err);
			loginError = loginErrorMessage(err);
			busy = false;
		} finally {
			if (attempt === current) verifying = false;
		}
	}

	async function continueWithoutUpgrade(held: PendingTwoFactorLogin) {
		heldTwoFactor = null;
		twoFaBusy = true;
		try {
			const outcome = await skipCredentialUpgrade(held);
			if (outcome.status === 'complete') await navigateAfterLogin(outcome.result.slot);
		} catch (err) {
			console.error('login failed', err);
			await resetToPasswordStep(loginErrorMessage(err));
		}
	}

	async function resetToPasswordStep(message: string | null, leaving = false) {
		const held = heldTwoFactor;
		if (held && !leaving && upgradeSkippable(held)) return continueWithoutUpgrade(held);
		heldTwoFactor = null;
		if (held) await abandonTwoFactorLogin(held);
		const reset = () => {
			pendingTwoFactor = null;
			twoFaError = null;
			twoFaKeyNotice = null;
			twoFaFailures = 0;
			twoFaAgain = false;
			twoFaBusy = false;
			loginError = message;
		};
		if (pendingTwoFactor) advance(reset);
		else reset();
	}

	async function runTwoFactor(fn: (pending: PendingTwoFactorLogin) => Promise<PerformLoginOutcome>) {
		const pending = pendingTwoFactor;
		if (!pending || twoFaBusy) return;
		if (Date.now() > pending.expiresAt) {
			await resetToPasswordStep(m.auth_login_2fa_expired());
			return;
		}
		twoFaBusy = true;
		twoFaError = null;
		twoFaKeyNotice = null;
		try {
			const outcome = await fn(pending);
			if (heldTwoFactor === pending) heldTwoFactor = null;
			if (outcome.status === 'twoFactorRequired') {
				heldTwoFactor = outcome.pending;
				pendingTwoFactor = outcome.pending;
				twoFaAgain = true;
				twoFaFailures = 0;
				twoFaBusy = false;
				return;
			}
			await navigateAfterLogin(outcome.result.slot);
		} catch (err) {
			if (err instanceof TwoFactorRejectedError) {
				twoFaFailures += 1;
				if (twoFaFailures >= 5 || Date.now() > pending.expiresAt) {
					await resetToPasswordStep(m.auth_login_2fa_expired());
					return;
				}
				twoFaError = m.auth_login_2fa_rejected();
				twoFaBusy = false;
				return;
			}
			if (err instanceof TwoFactorExpiredError) {
				await resetToPasswordStep(m.auth_login_2fa_expired());
				return;
			}
			const failure = webauthnFailure(err);
			if (failure) {
				if (failure !== 'aborted') twoFaKeyNotice = webauthnFailureMessage(failure);
				twoFaBusy = false;
				return;
			}
			console.error('two-factor failed', err);
			if (pending.upgrade && !(err instanceof ApiCallError)) {
				heldTwoFactor = null;
				await resetToPasswordStep(loginErrorMessage(err));
				return;
			}
			twoFaError = m.auth_login_2fa_failed();
			twoFaBusy = false;
		}
	}

	$effect(() => {
		const pending = pendingTwoFactor;
		if (!pending) return;
		const expire = () => {
			if (twoFaBusy) expiry = setTimeout(expire, 1000);
			else void resetToPasswordStep(m.auth_login_2fa_expired());
		};
		let expiry = setTimeout(expire, Math.max(0, pending.expiresAt - Date.now()));
		const onPageHide = () => void resetToPasswordStep(null, true);
		window.addEventListener('pagehide', onPageHide);
		return () => {
			clearTimeout(expiry);
			window.removeEventListener('pagehide', onPageHide);
			if (heldTwoFactor === pending) {
				heldTwoFactor = null;
				void abandonTwoFactorLogin(pending);
			}
		};
	});
</script>

{#snippet addr(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet forgotLink()}<Button variant="link" href={`/recover?email=${encodeURIComponent(identifier)}`}>{m.auth_login_forgot_password()}</Button>{/snippet}

<svelte:head>
	<title>{m.auth_login_page_title()}</title>
</svelte:head>

{#if pendingTwoFactor}
	{#key pendingTwoFactor.pendingToken}
		<TwoFactorChallenge
			email={pendingTwoFactor.email}
			methods={pendingTwoFactor.methods}
			busy={twoFaBusy}
			{sealed}
			error={twoFaError}
			keyNotice={twoFaKeyNotice}
			onTotp={(code) => runTwoFactor((p) => submitTwoFactorTotp(p, code))}
			onBackupCode={(code) => runTwoFactor((p) => submitTwoFactorBackupCode(p, code))}
			onWebauthn={() => runTwoFactor((p) => submitTwoFactorWebauthn(p))}
			backLabel={upgradeSkippable(pendingTwoFactor) ? m.auth_family_invite_not_now() : undefined}
			onBack={() => resetToPasswordStep(null)}
		>
			{#snippet lede()}
				{#if twoFaAgain}
					<Rich text={m.auth_login_2fa_again_lede({ email: pendingTwoFactor?.email ?? '' })} tags={{ addr }} />
				{/if}
			{/snippet}
		</TwoFactorChallenge>
	{/key}
{:else}
	<AuthStep
		title={heading}
		{lede}
		prominent
		gate={step === 'password' ? 'ajar' : 'closed'}
		headerSwitch={addMode || unlocking}
		onsubmit={step === 'identify' ? continueToPassword : submit}
	>
		{#if step === 'identify'}
			<TextField
				id="login-email"
				bind:value={email}
				type="email"
				label={m.common_email_address()}
				placeholder="you@yourdomain.com"
				mono
				autocomplete="username"
				invalid={!!identifyError}
				describedby="login-email-err"
				focus
				normalize={(raw) => {
					touched = true;
					identifyError = null;
					return raw.trim();
				}}
			/>
			<Status id="login-email-err" tone={identifyError ? 'bad' : 'hint'} reserve>{identifyError ?? ''}</Status>
			{#if loginError}<FormError id="login-err">{loginError}</FormError>{/if}
			<AuthPrimary type="submit" disabled={email.trim().length === 0}>{m.common_continue()}</AuthPrimary>
		{:else}
			<AddressRow id="login-identifier" address={identifier} disabled={busy} onchange={changeEmail} />
			<PasswordField
				id="login-password"
				label={m.common_password()}
				bind:value={pw}
				autocomplete="current-password"
				invalid={!!loginError}
				describedby="login-err"
				disabled={busy}
				focus
				aux={forgotLink}
			/>
			<label class="af-tick">
				<Checkbox bind:checked={rememberMe} disabled={busy} />
				<span>{m.auth_login_remember_me()}<small>{m.auth_login_remember_hint()}</small></span>
			</label>
			{#if loginError}<FormError id="login-err">{loginError}</FormError>{/if}
			{#if sealed}
				<div transition:unfold><Status tone="ok">{m.auth_login_signed_in()}</Status></div>
			{/if}
			<AuthPrimary
				type="submit"
				disabled={!canSignIn || sealed}
				busy={busy && !sealed}
				busyLabel={verifying ? m.auth_login_verifying() : m.auth_login_signing_in()}
			>
				{m.auth_sign_in()}
			</AuthPrimary>
		{/if}
		{#if !addMode && !unlocking}<AccountSwitch />{/if}
	</AuthStep>
{/if}
