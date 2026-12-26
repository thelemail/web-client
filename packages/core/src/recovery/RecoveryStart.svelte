<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { accountHeadMessage } from '$core/auth/account-head-message';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { platform } from '$platform';
	import Icon from '$core/components/Icon.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import { delayed } from '$core/async/delayed.svelte';
	import { Button } from '$core/components/ui/button';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import {
		commitRecovery,
		prepareRecovery,
		RecoveryVaultLockedError,
		type RecoveryMaterial
	} from './setup';
	import { RECOVERY_KIT_FILENAME, recoveryKitBlob } from './kit';
	import { m } from '$paraglide/messages.js';

	interface Props {
		accountId: string;
		returnTo: string;
	}

	let { accountId, returnTo }: Props = $props();

	type Way = 'pdf' | 'copy' | 'print';

	let material = $state<RecoveryMaterial | null>(null);
	let generating = $state(false);
	let generateError = $state('');
	const preparing = delayed(() => !material && !generateError);
	let revealed = $state(false);
	let ack = $state(false);
	let saved = $state<Record<Way, boolean>>({ pdf: false, copy: false, print: false });
	let saveError = $state('');
	let submitting = $state(false);
	let submitError = $state('');
	let signingOut = $state(false);

	const email = $derived(
		accounts.list.find((a) => a.accountId === accountId)?.email ?? auth.email ?? ''
	);
	const words = $derived(material?.phrase ?? Array.from({ length: 12 }, () => ''));
	const canPrint = !platform.transport;
	const savedCount = $derived(Object.values(saved).filter(Boolean).length);
	const anySaved = $derived(savedCount > 0);
	const canFinish = $derived(!!material && revealed && ack && anySaved && !submitting);

	const ways = $derived([
		{ key: 'pdf' as const, icon: 'download' as const, title: m.recovery_start_way_pdf(), run: downloadPdf },
		{ key: 'copy' as const, icon: 'copy' as const, title: m.recovery_start_way_copy(), run: copyPhrase },
		...(canPrint ? [{ key: 'print' as const, icon: 'file' as const, title: m.recovery_start_way_print(), run: printPhrase }] : [])
	]);

	const printSections = $derived([
		{ heading: m.recovery_kit_what_heading(), body: m.recovery_kit_what_body() },
		{ heading: m.recovery_kit_keep_heading(), body: m.recovery_kit_keep_body() },
		{ heading: m.recovery_kit_new_heading(), body: m.recovery_kit_new_body() }
	]);

	async function generate() {
		if (generating) return;
		generating = true;
		generateError = '';
		try {
			material = await prepareRecovery(accountId);
		} catch (err) {
			if (isReauthenticationRequired(err)) {
				generateError = m.recovery_start_confirm_needed();
				return;
			}
			console.warn('recovery: generate failed', err);
			generateError =
				err instanceof RecoveryVaultLockedError
					? m.settings_ceremony_recovery_err_locked()
					: (accountHeadMessage(err) ?? m.settings_ceremony_recovery_err_generate());
		} finally {
			generating = false;
		}
	}

	onMount(() => {
		void generate();
	});

	async function downloadPdf() {
		if (!material) return;
		saveError = '';
		try {
			await platform.saveBlob(recoveryKitBlob(material.phrase, email), RECOVERY_KIT_FILENAME);
			saved.pdf = true;
		} catch (err) {
			console.warn('recovery: kit download failed', err);
			saveError = m.recovery_start_save_failed();
		}
	}

	async function copyPhrase() {
		if (!material) return;
		saveError = '';
		try {
			await navigator.clipboard.writeText(material.phrase.join(' '));
			saved.copy = true;
		} catch (err) {
			console.warn('recovery: clipboard write failed', err);
			saveError = m.recovery_start_copy_failed();
		}
	}

	function printPhrase() {
		if (!material) return;
		saveError = '';
		window.print();
		saved.print = true;
	}

	async function finish() {
		if (!canFinish || !material) return;
		submitting = true;
		submitError = '';
		try {
			await commitRecovery(material, accountId);
		} catch (err) {
			submitting = false;
			if (isReauthenticationRequired(err)) return;
			console.warn('recovery: setup failed', err);
			submitError = m.settings_ceremony_recovery_err_save();
			return;
		}
		auth.markRecoveryEnabled(accountId);
		void auth.loadProfile(accountId);
		await goto(returnTo);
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
	<Button variant="outline" size="sm" disabled={signingOut || submitting} onclick={signOut}>{m.settings_security_sign_out()}</Button>
{/snippet}

<AuthShell strip={false} action={signOutAction}>
	<AuthStep title={m.recovery_start_title()} lede={m.auth_s_recovery_sentence()} width="wide" compact>
		<div class="af-phrase">
			<ol class="af-words" class:masked={!revealed} aria-label={m.recovery_start_phrase_label()}>
				{#each words as w, i (i)}
					<li class="af-word"><span class="n">{i + 1}</span><b>{revealed && w ? w : '••••••'}</b></li>
				{/each}
			</ol>
			{#if !revealed}
				<div class="af-cover">
					{#if material}
						<Button variant="tonal" onclick={() => (revealed = true)}><Icon icon="eye" />{m.settings_ceremony_recovery_reveal()}</Button>
					{:else if generateError}
						<Status tone="bad">{generateError}</Status>
						<Button variant="neutral" size="sm" disabled={generating} onclick={generate}><Icon icon="retry" />{m.recovery_start_retry()}</Button>
					{:else if preparing.visible}
						<Status tone="busy">{m.settings_ceremony_recovery_generating()}</Status>
					{/if}
				</div>
			{/if}
		</div>
		<div class="af-ways" role="group" aria-label={m.auth_s_recovery_keep()}>
			{#each ways as way (way.key)}
				<Button variant="outline" size="sm" disabled={!revealed} onclick={way.run}>
					<Icon icon={saved[way.key] ? 'check' : way.icon} />{way.title}
				</Button>
			{/each}
		</div>
		<p class="af-fine">{m.recovery_start_phrase_note()}</p>
		<label class="af-tick">
			<Checkbox bind:checked={ack} />
			<span>{m.recovery_start_ack()}</span>
		</label>
		<Status tone={saveError ? 'bad' : 'hint'} reserve="tall">
			{#if saveError}{saveError}
			{:else if !revealed && material}{m.recovery_start_hint_reveal()}
			{:else if revealed && !anySaved}{m.recovery_start_hint_save()}
			{:else if revealed && !ack}{m.recovery_start_hint_ack()}{/if}
		</Status>
		{#if submitError}<FormError>{submitError}</FormError>{/if}
		<AuthPrimary disabled={!canFinish && !submitting} busy={submitting} busyLabel={m.settings_ceremony_recovery_saving()} onclick={finish}>
			{m.recovery_start_open_mailbox()}
		</AuthPrimary>
		<p class="af-fine">{m.recovery_start_footer()}</p>
	</AuthStep>

	{#if material && revealed}
		<div class="rk-print" aria-hidden="true">
			<p class="rk-print-eyebrow">{m.recovery_kit_eyebrow()}</p>
			<h1>{m.recovery_kit_title()}</h1>
			<h2>{m.recovery_kit_phrase_heading()}</h2>
			<ol class="rk-print-words">
				{#each material.phrase as w, i (i)}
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
