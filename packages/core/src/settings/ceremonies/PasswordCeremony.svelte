<script lang="ts">
	import { onMount } from 'svelte';
	import { Input } from '$core/components/ui/input';
	import Icon from '$core/components/Icon.svelte';
	import CeremonyShell from '../CeremonyShell.svelte';
	import ProgressRun from '../ProgressRun.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import { getTwoFactorStatus, init2faWebauthn, verify2faBackupCode, verify2faTotp, verify2faWebauthn } from '$core/api/twofactor';
	import { ApiCallError, type TwoFactorMethod, type TwoFactorProof, type TwoFactorVerifyResponse } from '$core/api/types';
	import { accountHeadMessage } from '$core/auth/account-head-message';
	import {
		abandonCredentialMigration,
		changePassword as startPasswordChange,
		completeCredentialMigration,
		CredentialMigrationError,
		resumeCredentialMigration,
		type MigrationStep,
		type PendingCredentialMigration
	} from '$core/auth/credential-migration';
	import { sessionStepUp } from '$core/auth/session-step-up';
	import { codeProof, enrolledMethods, webauthnProof } from '$core/auth/two-factor-proof';
	import { getAssertion, webauthnFailure, webauthnFailureMessage, webauthnSupported } from '$core/auth/webauthn';
	import { passwordReqs } from '$core/auth/password-policy';
	import { auth } from '$core/stores/session.svelte';
	import type { CeremonyKind } from '../data';
	import { Button } from '$core/components/ui/button';
	import { BACKUP_CODE_MAX_LENGTH, BACKUP_CODE_PLACEHOLDER } from '$core/auth/backup-codes';
	import { m } from '$paraglide/messages.js';

	interface Props {
		onClose: () => void;
		onComplete: (k: CeremonyKind) => void;
	}

	let { onClose, onComplete }: Props = $props();

	type Phase = 'verify' | 'newpw' | 'run' | 'twofa' | 'done';

	const accountId = auth.accountId;

	let phase = $state<Phase>('verify');
	let cur = $state('');
	let pw = $state('');
	let pw2 = $state('');

	let ready = $state(false);
	let loadFailed = $state(false);
	let enrolled = $state<TwoFactorMethod[]>([]);
	let verifying = $state(false);
	let verifyError = $state('');

	let pending = $state.raw<PendingCredentialMigration | null>(null);
	let pendingExpiresAt = 0;
	let codeMode = $state<'totp' | 'backup'>('totp');
	let code = $state('');
	let twoFaBusy = $state(false);
	let twoFaError = $state('');

	let runProgress = $state(0);
	let runError = $state('');
	let runRetryable = $state(true);

	let live = true;

	const needsFactor = $derived(enrolled.includes('totp') || enrolled.includes('webauthn'));
	const phases = $derived<Phase[]>(needsFactor ? ['verify', 'newpw', 'run', 'twofa', 'done'] : ['verify', 'newpw', 'run', 'done']);
	const STEP_LABELS: Record<Phase, () => string> = {
		verify: m.settings_ceremony_password_step_verify,
		newpw: m.settings_ceremony_password_step_new,
		run: m.settings_ceremony_password_step_rewrap,
		twofa: m.settings_ceremony_password_step_twofa,
		done: m.settings_ceremony_password_step_done
	};
	const steps = $derived(phases.map((p) => STEP_LABELS[p]()));
	const stepIndex = $derived(Math.max(0, phases.indexOf(phase)));

	const reqs = $derived(passwordReqs(pw));
	const allMet = $derived(reqs.every((r) => r.met));
	const match = $derived(pw2.length > 0 && pw === pw2);
	const differs = $derived(pw.length > 0 && pw !== cur);
	const pwReady = $derived(allMet && match && differs);

	const methods = $derived(phase === 'twofa' && pending ? pending.twoFactor.methods : enrolled);
	const hasTotp = $derived(methods.includes('totp'));
	const hasBackup = $derived(methods.includes('backupCode'));
	const hasWebauthn = $derived(methods.includes('webauthn') && webauthnSupported());
	const codeReady = $derived(codeMode === 'totp' ? /^\d{6}$/.test(code) : code.trim().length > 0);
	const canVerify = $derived(ready && cur.length > 0 && (!needsFactor || codeReady));
	const busy = $derived(verifying || twoFaBusy);

	const RUN_LINES = $derived([
		m.settings_ceremony_password_line_derive(),
		m.settings_ceremony_password_line_check(),
		m.settings_ceremony_password_line_server()
	]);
	const PROGRESS: Record<MigrationStep, number> = { staging: 0, proving: 1, activating: 2 };

	function resetCode() {
		code = '';
		codeMode = hasTotp ? 'totp' : 'backup';
	}

	async function prepare() {
		if (!accountId) return;
		loadFailed = false;
		verifyError = '';
		try {
			const [resumed, status] = await Promise.all([resumeCredentialMigration(accountId), getTwoFactorStatus(accountId)]);
			if (!live) return;
			enrolled = enrolledMethods(status);
			resetCode();
			ready = true;
			if (resumed?.active && resumed.kind === 'password_change') phase = 'done';
		} catch (err) {
			console.warn('password change: could not prepare', err);
			if (!live) return;
			loadFailed = true;
			verifyError = m.settings_ceremony_password_err_verify_network();
		}
	}

	onMount(() => {
		void prepare();
		return () => {
			live = false;
			dropPending();
		};
	});

	function dropPending() {
		const held = pending;
		pending = null;
		if (held) void abandonCredentialMigration(held);
	}

	function close() {
		dropPending();
		onClose();
	}

	async function verifyCurrent(proof: () => Promise<TwoFactorProof | null>) {
		if (verifying || !accountId || !ready || cur.length === 0) return;
		verifying = true;
		verifyError = '';
		try {
			const res = await sessionStepUp({ accountId, password: cur, proof });
			if (!res.ok) {
				verifyError = res.reason === 'scheme' ? m.settings_ceremony_twofa_err_upgrade() : m.settings_ceremony_password_err_incorrect();
				return;
			}
			await auth.adoptRotatedSession(res.session);
			resetCode();
			phase = 'newpw';
		} catch (err) {
			const failure = webauthnFailure(err);
			if (failure === 'aborted') return;
			if (failure) {
				verifyError = webauthnFailureMessage(failure);
				return;
			}
			console.warn('password change: verify failed', err);
			if (err instanceof ApiCallError && err.status === 401) {
				verifyError = needsFactor ? m.settings_ceremony_twofa_err_not_verified() : m.settings_ceremony_password_err_incorrect();
				code = '';
			} else if (err instanceof ApiCallError && err.status === 429) {
				verifyError = m.settings_ceremony_password_err_rate_limited();
			} else {
				verifyError = m.settings_ceremony_password_err_verify_network();
			}
		} finally {
			verifying = false;
		}
	}

	function submitVerify() {
		if (!canVerify) return;
		void verifyCurrent(() => Promise.resolve(needsFactor ? codeProof(codeMode, code) : null));
	}

	function restart() {
		dropPending();
		cur = '';
		code = '';
		twoFaError = '';
		verifyError = '';
		runError = '';
		runProgress = 0;
		runRetryable = true;
		phase = 'verify';
	}

	function succeed() {
		cur = '';
		pw = '';
		pw2 = '';
		phase = 'done';
	}

	function onStep(step: MigrationStep) {
		runProgress = PROGRESS[step];
	}

	async function changePassword() {
		if (!pwReady || !accountId) return;
		phase = 'run';
		runError = '';
		runRetryable = true;
		runProgress = 0;
		try {
			const outcome = await startPasswordChange({ accountId, password: pw, onStep });
			if (outcome.status === 'complete') {
				succeed();
				return;
			}
			if (!live) {
				void abandonCredentialMigration(outcome.pending);
				return;
			}
			pending = outcome.pending;
			pendingExpiresAt = Date.now() + outcome.pending.twoFactor.expiresInSeconds * 1000;
			twoFaError = '';
			resetCode();
			phase = 'twofa';
		} catch (err) {
			failRun(err);
		}
	}

	function failRun(err: unknown) {
		console.warn('password change: failed', err);
		phase = 'run';
		runRetryable = false;
		const refusal = accountHeadMessage(err);
		if (refusal) {
			runRetryable = true;
			runError = refusal;
		} else if (err instanceof CredentialMigrationError) {
			if (err.reason === 'locked') runError = m.settings_ceremony_password_err_locked();
			else if (err.reason === 'unknown_outcome') runError = m.settings_ceremony_password_err_dropped();
			else runError = m.settings_ceremony_password_err_rejected();
		} else if (err instanceof ApiCallError && (err.status === 401 || err.status === 403 || err.status === 409)) {
			runError = m.settings_ceremony_password_err_expired();
		} else if (err instanceof ApiCallError && err.status === 422) {
			runError = m.settings_ceremony_password_err_rejected();
		} else if (err instanceof ApiCallError && err.status === 429) {
			runRetryable = true;
			runError = m.settings_ceremony_password_err_rate_limited_then();
		} else {
			runRetryable = true;
			runError = m.settings_ceremony_password_err_update_server();
		}
	}

	async function runTwoFactor(verify: (pendingToken: string) => Promise<TwoFactorVerifyResponse>) {
		const held = pending;
		if (twoFaBusy || !held) return;
		twoFaBusy = true;
		twoFaError = '';
		try {
			if (Date.now() > pendingExpiresAt) {
				expire();
				return;
			}
			const res = await verify(held.twoFactor.pendingToken);
			pending = null;
			phase = 'run';
			try {
				await completeCredentialMigration(held, res.targetProof);
				succeed();
			} catch (err) {
				failRun(err);
			}
		} catch (err) {
			const failure = webauthnFailure(err);
			if (failure === 'aborted') return;
			if (failure) {
				twoFaError = webauthnFailureMessage(failure);
				return;
			}
			console.warn('password change: two-factor failed', err);
			if (err instanceof ApiCallError && (err.status === 404 || err.status === 410)) {
				expire();
				return;
			}
			code = '';
			twoFaError = err instanceof ApiCallError && err.status === 401 ? m.settings_ceremony_password_err_twofa_failed() : m.common_something_went_wrong();
		} finally {
			twoFaBusy = false;
		}
	}

	function expire() {
		dropPending();
		phase = 'run';
		runProgress = PROGRESS.proving;
		runRetryable = false;
		runError = m.settings_ceremony_password_err_expired();
	}

	function submitTwoFaCode() {
		if (twoFaBusy || !codeReady) return;
		const value = code.trim();
		void runTwoFactor((pendingToken) => (codeMode === 'totp' ? verify2faTotp({ pendingToken, code: value }) : verify2faBackupCode({ pendingToken, code: value })));
	}

	function submitTwoFaWebauthn() {
		void runTwoFactor(async (pendingToken) => {
			const options = await init2faWebauthn({ pendingToken });
			return verify2faWebauthn({ pendingToken, credential: await getAssertion(options) });
		});
	}

	function finish() {
		onComplete('password');
		onClose();
	}
</script>

{#snippet factor(submit: () => void, useKey: () => void)}
	{#if hasTotp || hasBackup}
		<div class="field">
			<label for="pwc-2fa-code">
				{codeMode === 'totp' ? m.settings_ceremony_password_authenticator_code() : m.settings_ceremony_password_backup_code()}
			</label>
			<Input
				id="pwc-2fa-code"
				class={['tin mono', codeMode === 'totp' ? 'otp' : 'bcode']}
				maxlength={codeMode === 'totp' ? 6 : BACKUP_CODE_MAX_LENGTH}
				inputmode={codeMode === 'totp' ? 'numeric' : 'text'}
				autocomplete={codeMode === 'totp' ? 'one-time-code' : 'off'}
				spellcheck={false}
				disabled={busy}
				value={code}
				oninput={(e) => {
					const v = (e.currentTarget as HTMLInputElement).value;
					code = codeMode === 'totp' ? v.replace(/\D/g, '') : v.toUpperCase();
				}}
				onkeydown={(e) => {
					if (e.key === 'Enter') submit();
				}}
				placeholder={codeMode === 'totp' ? '000000' : BACKUP_CODE_PLACEHOLDER}
			/>
		</div>
	{/if}
	{#if hasTotp && hasBackup}
		<Button
			variant="link"
			disabled={busy}
			onclick={() => {
				codeMode = codeMode === 'totp' ? 'backup' : 'totp';
				code = '';
			}}
		>
			{codeMode === 'totp' ? m.settings_ceremony_password_use_backup() : m.settings_ceremony_password_use_authenticator()}
		</Button>
	{/if}
	{#if hasWebauthn}
		<Button variant="tonal" size="sm" disabled={busy || (phase === 'verify' && cur.length === 0)} onclick={useKey}>
			<Icon icon="fingerprint" size={14} />{m.settings_ceremony_password_use_security_key()}
		</Button>
	{/if}
{/snippet}

<CeremonyShell
	icon="secure"
	eyebrow={m.settings_ceremony_password_eyebrow()}
	title={m.settings_ceremony_password_title()}
	{steps}
	step={stepIndex}
	onClose={close}
>
	{#if phase === 'verify'}
		<div class="cer-pane">
			<div class="cer-lede">
				<p>{m.settings_ceremony_password_verify_lede()}</p>
			</div>
			<div class="field">
				<label for="cur-pw">{m.settings_ceremony_password_current()}</label>
				<Input
					id="cur-pw"
					aria-invalid={!!verifyError || undefined}
					aria-describedby={verifyError ? 'cur-pw-err' : undefined}
					class="tin"
					type="password"
					bind:value={cur}
					placeholder={m.settings_ceremony_password_current_placeholder()}
					autocomplete="current-password"
					disabled={verifying}
					onkeydown={(e) => {
						if (e.key === 'Enter') submitVerify();
					}}
				/>
			</div>
			{#if needsFactor}
				{@render factor(submitVerify, () => void verifyCurrent(() => webauthnProof(accountId ?? undefined)))}
			{/if}
			{#if verifyError}
				<span class="errtext" role="alert" id="cur-pw-err"><Icon icon="error" size={13} /><span>{verifyError}</span></span>
			{/if}
		</div>
	{:else if phase === 'twofa'}
		<div class="cer-pane">
			<div class="cer-lede">
				<p>{m.settings_ceremony_password_twofa_lede()}</p>
			</div>
			{@render factor(submitTwoFaCode, submitTwoFaWebauthn)}
			{#if twoFaError}
				<span class="errtext" role="alert"><Icon icon="error" size={13} /><span>{twoFaError}</span></span>
			{/if}
		</div>
	{:else if phase === 'newpw'}
		<div class="cer-pane">
			<div class="field">
				<label for="new-pw">{m.settings_ceremony_password_new()}</label>
				<Input
					id="new-pw"
					class="tin"
					type="password"
					bind:value={pw}
					placeholder={m.settings_ceremony_password_new_placeholder()}
					autocomplete="new-password"
				/>
			</div>
			{#if pw.length > 0}
				<div class="pwc-reqs">
					{#each reqs as r (r.k)}
						<span class="pwc-req" class:met={r.met}>
							{#if r.met}<Icon icon="check" size={11} />{:else}<Icon icon="remove"
									size={11}
								/>{/if}
							{r.label}
						</span>
					{/each}
					<span class="pwc-req" class:met={differs}>
						{#if differs}<Icon icon="check" size={11} />{:else}<Icon icon="remove"
								size={11}
							/>{/if}
						{m.settings_ceremony_password_req_differs()}
					</span>
				</div>
			{/if}
			<div class="field">
				<label for="new-pw2">{m.settings_ceremony_password_confirm()}</label>
				<Input
					id="new-pw2"
					aria-invalid={(pw2.length > 0 && !match) || undefined}
					aria-describedby={pw2.length > 0 && !match ? 'new-pw2-err' : undefined}
					class="tin"
					type="password"
					bind:value={pw2}
					placeholder={m.settings_ceremony_password_confirm_placeholder()}
					autocomplete="new-password"
					onkeydown={(e) => {
						if (e.key === 'Enter' && pwReady) void changePassword();
					}}
				/>
			</div>
			{#if pw2.length > 0 && !match}
				<span class="errtext" role="alert" id="new-pw2-err"><Icon icon="error" size={13} /><span>{m.settings_ceremony_password_mismatch()}</span></span>
			{/if}
			<div class="inline-warn">
				<Icon icon="passkey" size={15} />
				<span>{m.settings_ceremony_password_rewrap_warning()}</span>
			</div>
		</div>
	{:else if phase === 'run'}
		<div class="cer-pane">
			<ProgressRun label={m.settings_ceremony_password_progress()} lines={RUN_LINES} progress={runProgress} />
			{#if runError}
				<span class="errtext" role="alert"><Icon icon="error" size={13} /><span>{runError}</span></span>
			{/if}
		</div>
	{:else}
		<DoneScreen
			icon="secure"
			title={m.settings_ceremony_password_done_title()}
			desc={m.settings_ceremony_password_done_desc()}
		/>
	{/if}

	{#snippet footer()}
		{#if phase === 'verify'}
			<Button variant="neutral" onclick={close}>{m.common_cancel()}</Button>
			{#if loadFailed}
				<Button variant="primary" onclick={() => void prepare()}>{m.common_retry()}</Button>
			{:else}
				<Button variant="primary" disabled={!canVerify || verifying} onclick={submitVerify}>
					{#if verifying}
						{m.settings_ceremony_password_checking()}
					{:else}
						{m.common_continue()}<Icon icon="right" size={15} />
					{/if}
				</Button>
			{/if}
		{:else if phase === 'twofa'}
			<Button variant="ghost" disabled={twoFaBusy} onclick={restart}>
				{m.settings_ceremony_password_start_over()}
			</Button>
			<Button variant="primary" disabled={twoFaBusy || !codeReady} onclick={submitTwoFaCode}>
				{#if twoFaBusy}
					{m.settings_ceremony_password_verifying()}
				{:else}
					{m.settings_ceremony_password_verify()}<Icon icon="right" size={15} />
				{/if}
			</Button>
		{:else if phase === 'newpw'}
			<Button variant="neutral" onclick={close}>{m.common_cancel()}</Button>
			<Button variant="primary" disabled={!pwReady} onclick={() => void changePassword()}>
				{m.settings_ceremony_password_submit()}<Icon icon="right" size={15} />
			</Button>
		{:else if phase === 'run'}
			{#if runError}
				<Button variant="ghost" onclick={restart}>{m.settings_ceremony_password_start_over()}</Button>
				{#if runRetryable}
					<Button variant="primary" onclick={() => void changePassword()}>
						{m.common_retry()}
					</Button>
				{/if}
			{/if}
		{:else if phase === 'done'}
			<Button variant="primary" onclick={finish}>{m.common_done()}</Button>
		{/if}
	{/snippet}
</CeremonyShell>

<style>
	.pwc-reqs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
		margin-top: -4px;
	}
	.pwc-req {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 12px;
		color: var(--fg-muted);
	}
	.pwc-req.met {
		color: var(--pine-700);
	}
</style>
