<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { platform } from '$platform';
	import Icon from '$core/components/Icon.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import Status from '$core/auth/form/Status.svelte';
	import TextField from '$core/auth/form/TextField.svelte';
	import { delayed } from '$core/async/delayed.svelte';
	import { Button } from '$core/components/ui/button';
	import { PHRASE_WORDS } from '$core/keystore/recoverykit/phrase';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { deferRecovery } from './deferral';
	import { KitFlow } from './kit-flow.svelte';
	import type { RecoveryReason } from './reason';
	import { PhraseCopies } from './phrase-copies.svelte';
	import PhraseWords from './PhraseWords.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		accountId: string;
		returnTo: string;
		reason?: RecoveryReason | null;
	}

	let { accountId, returnTo, reason = null }: Props = $props();

	type Step = 'words' | 'confirm' | 'file' | 'blocked';
	const order: Step[] = ['words', 'confirm', 'file'];

	// svelte-ignore state_referenced_locally
	const flow = new KitFlow(accountId);
	const copies = new PhraseCopies();

	let step = $state<Step>('words');
	let revealed = $state(false);
	let opening = $state(false);
	let signingOut = $state(false);
	let picker = $state<HTMLInputElement | null>(null);

	const lede = $derived.by(() => {
		if (reason === 'older') return m.recovery_start_lede_older();
		return reason === 'none' ? m.recovery_start_lede_none() : m.auth_s_recovery_sentence();
	});
	const steps = $derived({ total: order.length, current: order.indexOf(step) });
	const preparing = delayed(() => !flow.kit && !flow.error);
	const email = $derived(accounts.list.find((a) => a.accountId === accountId)?.email ?? auth.email ?? '');
	const words = $derived(flow.kit?.words ?? Array.from({ length: PHRASE_WORDS }, () => ''));
	const canPrint = !platform.transport;
	const wrong = $derived(flow.quiz?.questions.some((q, i) => flow.quiz!.answers[i].length > 0 && !q.word.startsWith(flow.quiz!.answers[i].trim().toLowerCase())) ?? false);

	const ways = $derived([
		{ key: 'pdf', done: copies.pdf, icon: 'download' as const, title: m.recovery_start_way_pdf(), run: () => copies.download(words, email) },
		{ key: 'copy', done: copies.copied, icon: 'copy' as const, title: m.recovery_start_way_copy(), run: () => copies.copy(words) },
		...(canPrint ? [{ key: 'print', done: copies.printed, icon: 'file' as const, title: m.recovery_start_way_print(), run: () => copies.print() }] : [])
	]);

	const printSections = $derived([
		{ heading: m.recovery_kit_what_heading(), body: m.recovery_kit_what_body() },
		{ heading: m.recovery_kit_keep_heading(), body: m.recovery_kit_keep_body() },
		{ heading: m.recovery_kit_new_heading(), body: m.recovery_kit_new_body() }
	]);

	function show(next: Step) {
		advance(() => (step = next));
	}

	async function prepare() {
		const ready = await flow.prepare();
		if (flow.blocked) show('blocked');
		else if (ready && step === 'blocked') show('words');
	}

	onMount(() => {
		void prepare();
	});

	async function activate() {
		if (!(await flow.activate())) return;
		advance(() => {
			step = 'file';
			flow.forgetWords();
		});
		if (!flow.file) await flow.load();
	}

	function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const picked = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (picked) void flow.check(picked);
	}

	async function open() {
		if (opening) return;
		opening = true;
		await goto(returnTo);
	}

	function later() {
		deferRecovery(accountId);
		return open();
	}

	function fileAction() {
		if (flow.checked) void open();
		else if (!flow.file) void flow.load();
		else if (flow.saved) picker?.click();
		else void flow.save();
	}

	async function signOut() {
		if (signingOut) return;
		signingOut = true;
		try {
			await auth.logoutAccount(accountId);
		} finally {
			await goto('/login');
		}
	}
</script>

{#snippet signOutAction()}
	<Button variant="outline" size="sm" disabled={signingOut || flow.working} onclick={signOut}>{m.settings_security_sign_out()}</Button>
{/snippet}

<AuthShell strip={false} action={signOutAction}>
	{#if step === 'words'}
		<AuthStep title={m.recovery_start_title()} {lede} width="wide" compact {steps}>
			<PhraseWords {words} {revealed} label={m.recovery_start_phrase_label()}>
				{#snippet cover()}
					{#if flow.kit}
						<Button variant="tonal" onclick={() => (revealed = true)}><Icon icon="eye" />{m.settings_ceremony_recovery_reveal()}</Button>
					{:else if flow.error}
						<Status tone="bad">{flow.error}</Status>
						<Button variant="neutral" size="sm" disabled={flow.working || opening} onclick={prepare}><Icon icon="sync" />{m.recovery_start_retry()}</Button>
						{#if flow.failed}
							<Button variant="neutral" size="sm" disabled={opening} onclick={later}>{m.recovery_start_file_later()}</Button>
						{/if}
					{:else if preparing.visible}
						<Status tone="busy">{m.settings_ceremony_recovery_generating()}</Status>
					{/if}
				{/snippet}
			</PhraseWords>
			<div class="af-ways" role="group" aria-label={m.auth_s_recovery_keep()}>
				{#each ways as way (way.key)}
					<Button variant="outline" size="sm" disabled={!revealed} onclick={way.run}>
						<Icon icon={way.done ? 'check' : way.icon} />{way.title}
					</Button>
				{/each}
			</div>
			<Status tone={copies.error ? 'bad' : 'hint'} reserve="tall">{copies.error || m.recovery_start_phrase_note()}</Status>
			<AuthPrimary disabled={!revealed} onclick={() => show('confirm')}>{m.common_continue()}</AuthPrimary>
			<p class="af-fine">{m.recovery_start_footer()}</p>
		</AuthStep>
	{:else if step === 'confirm' && flow.quiz}
		{@const quiz = flow.quiz}
		<AuthStep title={m.recovery_start_confirm_title()} lede={m.offline_kit_words_confirm()} width="wide" {steps} onsubmit={activate}>
			{#each quiz.questions as q, i (q.index)}
				<TextField
					id="quiz-{q.index}"
					bind:value={quiz.answers[i]}
					label={m.settings_ceremony_recovery_word_n({ n: q.index + 1 })}
					mono
					autocomplete="off"
					disabled={flow.working}
					focus={i === 0}
				/>
			{/each}
			<Status tone={flow.error || wrong ? 'bad' : 'hint'} reserve="tall">
				{flow.error || (wrong ? m.recovery_start_confirm_wrong() : '')}
			</Status>
			<AuthPrimary type="submit" disabled={opening || (!quiz.correct && !flow.working)} busy={flow.working} busyLabel={m.settings_ceremony_recovery_saving()}>
				{m.common_continue()}
			</AuthPrimary>
			<p class="af-row">
				<Button variant="linkMuted" disabled={flow.working || opening} onclick={() => show('words')}>{m.offline_kit_words_again()}</Button>
				{#if flow.failed}
					<Button variant="linkMuted" disabled={opening} onclick={later}>{m.recovery_start_file_later()}</Button>
				{/if}
			</p>
		</AuthStep>
	{:else if step === 'file'}
		<AuthStep title={m.recovery_start_file_title()} lede={m.recovery_start_file_lede()} width="wide" {steps}>
			<input bind:this={picker} class="af-hidden-user" type="file" tabindex="-1" aria-hidden="true" accept=".json,application/json" onchange={pick} />
			<Status tone={flow.error ? 'bad' : flow.checked ? 'ok' : 'hint'} reserve="tall">
				{#if flow.error}{flow.error}
				{:else if flow.checked}{m.offline_kit_done_title()}
				{:else if flow.saved}{m.recovery_start_file_check_hint()}{/if}
			</Status>
			<AuthPrimary busy={flow.working || opening} busyLabel={m.common_loading()} onclick={fileAction}>
				{#if flow.checked}{m.common_continue()}
				{:else if !flow.file}{m.recovery_start_retry()}
				{:else if flow.saved}{m.offline_kit_file_choose()}
				{:else}{m.offline_kit_file_save()}{/if}
			</AuthPrimary>
			<p class="af-row">
				{#if flow.saved && !flow.checked}
					<Button variant="linkMuted" disabled={flow.working} onclick={() => flow.save()}>{m.recovery_start_file_again()}</Button>
				{/if}
				{#if !flow.checked}
					<Button variant="linkMuted" disabled={flow.working || opening} onclick={open}>{m.recovery_start_file_later()}</Button>
				{/if}
			</p>
		</AuthStep>
	{:else if step === 'blocked'}
		<AuthStep title={m.recovery_start_blocked_title()} lede={m.recovery_start_blocked_lede()} width="wide">
			<AuthPrimary busy={opening} busyLabel={m.common_loading()} onclick={later}>{m.common_continue()}</AuthPrimary>
			<p class="af-row"><Button variant="linkMuted" disabled={flow.working || opening} onclick={prepare}>{m.recovery_start_retry()}</Button></p>
		</AuthStep>
	{/if}

	{#if flow.kit && revealed}
		<div class="rk-print" aria-hidden="true">
			<p class="rk-print-eyebrow">{m.recovery_kit_eyebrow()}</p>
			<h1>{m.recovery_kit_title()}</h1>
			<h2>{m.recovery_kit_phrase_heading()}</h2>
			<ol class="rk-print-words">
				{#each flow.kit.words as w, i (i)}
					<li><span class="rk-print-n">{i + 1}</span><span class="rk-print-w">{w}</span></li>
				{/each}
			</ol>
			{#each printSections as s (s.heading)}
				<h2>{s.heading}</h2>
				<p>{s.body}</p>
			{/each}
		</div>
	{/if}
</AuthShell>

<style>
	.rk-print {
		display: none;
	}
	@media print {
		:global(.auth > :not(.auth-middle)),
		:global(.auth-middle > :not(.rk-print)) {
			display: none !important;
		}
		:global(.auth),
		:global(.auth-middle) {
			display: block;
			min-height: 0;
			padding: 0;
			background: #fff;
		}
		.rk-print {
			display: block;
			color: #000;
			font-family: var(--font-sans);
			font-size: 11pt;
			line-height: 1.5;
		}
		.rk-print-eyebrow {
			font-family: var(--font-mono);
			font-size: 8pt;
			letter-spacing: 0.09em;
			text-transform: uppercase;
			margin: 0 0 6pt;
		}
		.rk-print h1 {
			font-size: 20pt;
			font-weight: 600;
			margin: 0 0 18pt;
		}
		.rk-print h2 {
			font-size: 11pt;
			font-weight: 600;
			margin: 16pt 0 4pt;
		}
		.rk-print p {
			margin: 0;
		}
		.rk-print-words {
			list-style: none;
			padding: 0;
			margin: 8pt 0 0;
			display: grid;
			grid-template-columns: repeat(3, 1fr);
			gap: 6pt;
		}
		.rk-print-words li {
			display: flex;
			gap: 8pt;
			align-items: baseline;
			border: 0.75pt solid #999;
			border-radius: 4pt;
			padding: 7pt 9pt;
		}
		.rk-print-n {
			font-family: var(--font-mono);
			font-size: 8pt;
			color: #555;
			min-width: 12pt;
			text-align: right;
		}
		.rk-print-w {
			font-family: var(--font-mono);
			font-size: 13pt;
			font-weight: 600;
		}
	}
</style>
