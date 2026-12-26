<script lang="ts">
	import { Input } from '$core/components/ui/input';
	import { accountHeadMessage } from '$core/auth/account-head-message';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { platform } from '$platform';
	import Icon from '$core/components/Icon.svelte';
	import {
		faArrowLeft,
		faArrowRight,
		faCheck,
		faCircleExclamation,
		faCopy,
		faDownload,
		faEye,
		faLifeRing,
		faLock,
		faShieldCheck,
		faTriangleExclamation,
		faXmark
	} from '@fortawesome/pro-regular-svg-icons';
	import CeremonyShell from '../CeremonyShell.svelte';
	import SecretLeaveConfirm from '../SecretLeaveConfirm.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import { auth } from '$core/stores/session.svelte';
	import {
		commitRecovery,
		prepareRecovery,
		RecoveryVaultLockedError,
		type RecoveryMaterial
	} from '$core/recovery/setup';
	import { RECOVERY_KIT_FILENAME, recoveryKitBlob } from '$core/recovery/kit';
	import type { CeremonyKind } from '../data';
	import { Button } from '$core/components/ui/button';
	import { Checkbox } from '$core/components/ui/checkbox';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		onClose: () => void;
		onComplete: (k: CeremonyKind) => void;
	}

	let { onClose, onComplete }: Props = $props();

	let step = $state(0);
	let ack = $state(false);
	let revealed = $state(false);
	let saved = $state(false);
	let setup = $state<RecoveryMaterial | null>(null);
	let setupAccountId = $state<string | null>(null);
	let generating = $state(false);
	let generateError = $state('');
	let submitting = $state(false);
	let submitError = $state('');
	let quizIdx = $state<number[]>([]);
	let answers = $state(['', '', '']);

	const regenerating = $derived(auth.recoveryEnabled === true);

	const quiz = $derived(
		setup ? quizIdx.map((i) => ({ i, word: setup!.phrase[i] })) : []
	);
	const allCorrect = $derived(
		quiz.length > 0 && quiz.every((q, j) => answers[j].trim().toLowerCase() === q.word)
	);

	const steps = $derived([
		m.settings_ceremony_recovery_step_why(),
		m.settings_ceremony_recovery_step_phrase(),
		m.settings_ceremony_recovery_step_confirm(),
		m.settings_ceremony_recovery_step_done()
	]);

	function pickQuizIndices(): number[] {
		const pool = Array.from({ length: 12 }, (_, i) => i);
		const rnd = new Uint32Array(11);
		crypto.getRandomValues(rnd);
		for (let i = pool.length - 1; i > 0; i--) {
			const j = rnd[pool.length - 1 - i] % (i + 1);
			[pool[i], pool[j]] = [pool[j], pool[i]];
		}
		return pool.slice(0, 3).sort((a, b) => a - b);
	}

	async function generate() {
		if (generating) return;
		const accountId = auth.accountId;
		if (!accountId) return;
		generating = true;
		generateError = '';
		try {
			setup = await prepareRecovery(accountId);
			setupAccountId = accountId;
			quizIdx = pickQuizIndices();
			answers = ['', '', ''];
			revealed = false;
			saved = false;
			step = 1;
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			console.warn('recovery: generate failed', err);
			generateError =
				err instanceof RecoveryVaultLockedError
					? m.settings_ceremony_recovery_err_locked()
					: (accountHeadMessage(err) ?? m.settings_ceremony_recovery_err_generate());
		} finally {
			generating = false;
		}
	}

	let copyFailed = $state(false);
	let leaving = $state(false);

	function requestClose() {
		if (setup && step === 1 && revealed && !saved) leaving = true;
		else onClose();
	}

	async function copyPhrase() {
		if (!setup) return;
		try {
			await navigator.clipboard.writeText(setup.phrase.join(' '));
			saved = true;
			copyFailed = false;
		} catch (err) {
			console.warn('recovery: clipboard write failed', err);
			copyFailed = true;
		}
	}

	async function downloadKit() {
		if (!setup) return;
		await platform.saveBlob(recoveryKitBlob(setup.phrase, auth.email ?? ''), RECOVERY_KIT_FILENAME);
		saved = true;
		copyFailed = false;
	}

	async function confirmAndStore() {
		if (!setup || !setupAccountId || submitting) return;
		submitting = true;
		submitError = '';
		try {
			await commitRecovery(setup, setupAccountId);
			void auth.loadProfile(setupAccountId);
			step = 3;
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			console.warn('recovery: setup failed', err);
			submitError = m.settings_ceremony_recovery_err_save();
		} finally {
			submitting = false;
		}
	}

	function finish() {
		setup = null;
		onComplete('recovery');
		onClose();
	}
</script>

<CeremonyShell
	icon={faLifeRing}
	eyebrow={m.settings_ceremony_recovery_eyebrow()}
	title={m.settings_ceremony_recovery_title()}
	{steps}
	{step}
	onClose={requestClose}
>
	{#if step === 0}
		<div class="cer-pane">
			<div class="cer-lede">
				<p>
					<Rich text={m.settings_ceremony_recovery_lede_zero_access()} tags={{ b: bold }} />
				</p>
				<p>{m.settings_ceremony_recovery_lede_spare_key()}</p>
				{#if regenerating}
					<p>
						<Rich text={m.settings_ceremony_recovery_lede_regenerate()} tags={{ b: bold }} />
					</p>
				{/if}
			</div>
			<ul class="cer-points">
				<li><Icon icon={faShieldCheck} size={16} /><span>{m.settings_ceremony_recovery_point_offline()}</span></li>
				<li>
					<Icon icon={faTriangleExclamation} size={16} /><span>{m.settings_ceremony_recovery_point_gone()}</span>
				</li>
				<li>
					<Icon icon={faLock} size={16} /><span>{m.settings_ceremony_recovery_point_deed()}</span>
				</li>
			</ul>
			<div class="cer-ack">
				<Checkbox id="recovery-ack" bind:checked={ack} />
				<label for="recovery-ack">{m.settings_ceremony_recovery_ack()}</label>
			</div>
			{#if generateError}
				<span class="errtext" role="alert"><Icon icon={faCircleExclamation} size={13} /><span>{generateError}</span></span>
			{/if}
		</div>
	{:else if step === 1 && setup}
		<div class="cer-pane">
			<div class="cer-instruct">
				<Rich text={m.settings_ceremony_recovery_instruct_write()} tags={{ b: bold }} />
			</div>
			<div class="phrase-grid" class:shown={revealed}>
				{#each setup.phrase as w, i (i)}
					<div class="pw">
						<span class="pw-n">{i + 1}</span>
						<span class="pw-w">{w}</span>
					</div>
				{/each}
				{#if !revealed}
					<button type="button" class="phrase-cover" onclick={() => (revealed = true)}>
						<Icon icon={faEye} size={18} />{m.settings_ceremony_recovery_reveal()}
						<span class="pc-sub">{m.settings_ceremony_recovery_reveal_sub()}</span>
					</button>
				{/if}
			</div>
			<div class="phrase-acts">
				<Button variant="neutral" size="sm" disabled={!revealed} onclick={copyPhrase}>
					<Icon icon={faCopy} size={14} />{m.common_copy()}
				</Button>
				<Button variant="neutral" size="sm" disabled={!revealed} onclick={downloadKit}>
					<Icon icon={faDownload} size={14} />{m.settings_ceremony_recovery_download()}
				</Button>
				{#if saved}<span class="phrase-saved"><Icon icon={faCheck} size={13} />{m.settings_ceremony_recovery_saved()}</span>{/if}
			</div>
			{#if copyFailed}
				<span class="errtext" role="alert"><Icon icon={faCircleExclamation} size={13} /><span>{m.settings_secret_copy_failed_phrase()}</span></span>
			{/if}
		</div>
	{:else if step === 2}
		<div class="cer-pane">
			<div class="cer-instruct">{m.settings_ceremony_recovery_instruct_confirm()}</div>
			<div class="quiz">
				{#each quiz as q, j (q.i)}
					{@const val = answers[j]}
					{@const ok = val.trim().toLowerCase() === q.word}
					{@const bad = val.length > 0 && !ok}
					<div class="quiz-row" class:ok class:bad>
						<span class="quiz-n" id="quiz-word-{q.i}">{m.settings_ceremony_recovery_word_n({ n: q.i + 1 })}</span>
						<Input
							class="tin mono"
							aria-labelledby="quiz-word-{q.i}"
							value={val}
							placeholder="…"
							autocomplete="off"
							autocapitalize="none"
							spellcheck={false}
							oninput={(e) =>
								(answers = answers.map((x, k) =>
									k === j ? (e.currentTarget as HTMLInputElement).value : x
								))}
						/>
						{#if ok}<Icon icon={faCheck} size={16} />{:else if bad}<Icon icon={faXmark} size={16} />{/if}
					</div>
				{/each}
			</div>
			<Button variant="link" class="quiz-back" onclick={() => (step = 1)}>
				<Icon icon={faEye} size={14} />{m.settings_ceremony_recovery_show_again()}
			</Button>
			{#if submitError}
				<span class="errtext" role="alert"><Icon icon={faCircleExclamation} size={13} /><span>{submitError}</span></span>
			{/if}
		</div>
	{:else}
		<DoneScreen
			icon={faShieldCheck}
			title={m.settings_ceremony_recovery_done_title()}
			desc={m.settings_ceremony_recovery_done_desc()}
		>
			<div class="cer-reminder">
				<Icon icon={faLock} size={15} />{m.settings_ceremony_recovery_done_reminder()}
			</div>
		</DoneScreen>
	{/if}

	{#snippet footer()}
		{#if step === 0}
			<Button variant="neutral" onclick={onClose}>{m.common_cancel()}</Button>
			<Button variant="primary" disabled={!ack || generating} onclick={generate}>
				{#if generating}
					{m.settings_ceremony_recovery_generating()}
				{:else}
					{m.settings_ceremony_recovery_generate()}<Icon icon={faArrowRight} size={15} />
				{/if}
			</Button>
		{:else if step === 1}
			<Button variant="neutral" onclick={() => (step = 0)}>
				<Icon icon={faArrowLeft} size={15} />{m.common_back()}
			</Button>
			<Button variant="primary" disabled={!revealed} onclick={() => (step = 2)}>
				{m.settings_ceremony_recovery_written_down()}<Icon icon={faArrowRight} size={15} />
			</Button>
		{:else if step === 2}
			<Button variant="neutral" onclick={() => (step = 1)}>
				<Icon icon={faArrowLeft} size={15} />{m.common_back()}
			</Button>
			<Button variant="primary" disabled={!allCorrect || submitting} onclick={confirmAndStore}>
				{#if submitting}
					{m.settings_ceremony_recovery_saving()}
				{:else}
					{m.settings_ceremony_recovery_confirm_finish()}<Icon icon={faCheck} size={15} />
				{/if}
			</Button>
		{:else}
			<Button variant="primary" onclick={finish}>{m.common_done()}</Button>
		{/if}
	{/snippet}
</CeremonyShell>

{#if leaving}
	<SecretLeaveConfirm desc={m.settings_secret_leave_recovery()} onStay={() => (leaving = false)} onLeave={onClose} />
{/if}

{#snippet bold(t: string)}<b>{t}</b>{/snippet}
