<script lang="ts">
	import { onMount } from 'svelte';
	import { Input } from '$core/components/ui/input';
	import Icon from '$core/components/Icon.svelte';
	import CeremonyShell from '../CeremonyShell.svelte';
	import ProgressRun from '../ProgressRun.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import { getTwoFactorStatus } from '$core/api/twofactor';
	import { ApiCallError } from '$core/api/types';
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
	import { enrolledMethods } from '$core/auth/two-factor-proof';
	import { passwordReqs } from '$core/auth/password-policy';
	import { auth } from '$core/stores/session.svelte';
	import type { CeremonyKind } from '../data';
	import { Button } from '$core/components/ui/button';
	import FactorFields from './FactorFields.svelte';
	import PasswordCheckPane from './PasswordCheckPane.svelte';
	import { PasswordCheck, TargetFactor } from './password-check.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		onClose: () => void;
		onComplete: (k: CeremonyKind) => void;
	}

	let { onClose, onComplete }: Props = $props();

	type Phase = 'verify' | 'newpw' | 'run' | 'twofa' | 'done';

	const accountId = auth.accountId;

	let phase = $state<Phase>('verify');
	const check = new PasswordCheck(accountId ?? '');
	const target = new TargetFactor();
	let pw = $state('');
	let pw2 = $state('');

	let loadFailed = $state(false);

	let pending = $state.raw<PendingCredentialMigration | null>(null);

	let runProgress = $state(0);
	let runError = $state('');
	let runRetryable = $state(true);

	let live = true;

	const phases = $derived<Phase[]>(check.factor.required ? ['verify', 'newpw', 'run', 'twofa', 'done'] : ['verify', 'newpw', 'run', 'done']);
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
	const differs = $derived(pw.length > 0 && pw !== check.password);
	const pwReady = $derived(allMet && match && differs);

	const RUN_LINES = $derived([
		m.settings_ceremony_password_line_derive(),
		m.settings_ceremony_password_line_check(),
		m.settings_ceremony_password_line_server()
	]);
	const PROGRESS: Record<MigrationStep, number> = { staging: 0, proving: 1, activating: 2 };

	async function prepare() {
		if (!accountId) return;
		loadFailed = false;
		check.error = '';
		try {
			const [resumed, status] = await Promise.all([resumeCredentialMigration(accountId), getTwoFactorStatus(accountId)]);
			if (!live) return;
			check.factor.use(enrolledMethods(status));
			check.prepared = true;
			if (resumed?.active && resumed.kind === 'password_change') phase = 'done';
		} catch (err) {
			console.warn('password change: could not prepare', err);
			if (!live) return;
			loadFailed = true;
			check.error = m.settings_ceremony_password_err_verify_network();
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

	async function verify(withKey = false) {
		if (await check.confirm(withKey)) phase = 'newpw';
	}

	function restart() {
		dropPending();
		check.password = '';
		check.factor.reset();
		check.error = '';
		runError = '';
		runProgress = 0;
		runRetryable = true;
		phase = 'verify';
	}

	function succeed() {
		check.password = '';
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
			target.open(outcome.pending.twoFactor);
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

	async function confirmTarget(withKey = false) {
		const held = pending;
		if (!held) return;
		const res = await target.confirm(withKey);
		if (!res) return;
		if (res === 'expired') {
			expire();
			return;
		}
		pending = null;
		phase = 'run';
		try {
			await completeCredentialMigration(held, res.targetProof);
			succeed();
		} catch (err) {
			failRun(err);
		}
	}

	function expire() {
		dropPending();
		phase = 'run';
		runProgress = PROGRESS.proving;
		runRetryable = false;
		runError = m.settings_ceremony_password_err_expired();
	}

	function finish() {
		onComplete('password');
		onClose();
	}
</script>

<CeremonyShell
	icon="secure"
	eyebrow={m.settings_ceremony_password_eyebrow()}
	title={m.settings_ceremony_password_title()}
	{steps}
	step={stepIndex}
	onClose={close}
>
	{#if phase === 'verify'}
		<PasswordCheckPane {check} lede={m.settings_ceremony_password_verify_lede()} onconfirm={(withKey) => void verify(withKey)} />
	{:else if phase === 'twofa'}
		<div class="cer-pane">
			<div class="cer-lede">
				<p>{m.settings_ceremony_password_twofa_lede()}</p>
			</div>
			<FactorFields factor={target.factor} busy={target.busy} onsubmit={() => void confirmTarget()} onkey={() => void confirmTarget(true)} />
			<p class="cer-note" data-tone="bad" role="alert">
				{#if target.error}<Icon icon="error" size={14} /><span>{target.error}</span>{/if}
			</p>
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
				<Button variant="primary" disabled={!check.ready} busy={check.busy} busyLabel={m.settings_ceremony_password_checking()} onclick={() => void verify()}>
					{m.common_continue()}<Icon icon="right" size={15} />
				</Button>
			{/if}
		{:else if phase === 'twofa'}
			<Button variant="ghost" disabled={target.busy} onclick={restart}>
				{m.settings_ceremony_password_start_over()}
			</Button>
			<Button variant="primary" disabled={!target.factor.ready} busy={target.busy} busyLabel={m.settings_ceremony_password_verifying()} onclick={() => void confirmTarget()}>
				{m.settings_ceremony_password_verify()}<Icon icon="right" size={15} />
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
