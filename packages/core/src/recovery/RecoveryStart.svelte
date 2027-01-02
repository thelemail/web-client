<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '$core/components/Icon.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import Note from '$core/auth/form/Note.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import { unfold } from '$core/auth/form/unfold';
	import { delayed } from '$core/async/delayed.svelte';
	import { Button } from '$core/components/ui/button';
	import { PHRASE_WORDS } from '$core/keystore/recoverykit/phrase';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { headPublication } from '$core/stores/headPublication.svelte';
	import { deferRecovery } from './deferral';
	import { KitFlow } from './kit-flow.svelte';
	import type { RecoveryReason } from './reason';
	import { PhraseCopies } from './phrase-copies.svelte';
	import { clearPasswordReset } from './reset-notice';
	import PhraseWords from './PhraseWords.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		accountId: string;
		returnTo: string;
		reason?: RecoveryReason | null;
	}

	let { accountId, returnTo, reason = null }: Props = $props();

	const DOWNLOAD_ATTEMPTS = 2;

	// svelte-ignore state_referenced_locally
	const flow = new KitFlow(accountId);
	const copies = new PhraseCopies();

	let step = $state<'words' | 'blocked'>('words');
	let setupFailed = $state(false);
	let opening = $state(false);
	let signingOut = $state(false);

	const lede = $derived.by(() => {
		if (reason === 'reset') return m.recovery_start_lede_reset();
		if (reason === 'older') return m.recovery_start_lede_older();
		return reason === 'none' ? m.recovery_start_lede_none() : m.auth_s_recovery_sentence();
	});
	const preparing = delayed(() => !flow.kit && !flow.error);
	const publication = $derived(headPublication.status(accountId));
	const progress = $derived.by(() => {
		if (publication === 'delayed') return m.head_publication_delayed();
		return publication ? m.head_publication_waiting() : m.settings_ceremony_recovery_generating();
	});
	const email = $derived(accounts.list.find((a) => a.accountId === accountId)?.email ?? auth.email ?? '');
	const words = $derived(flow.kit?.words ?? Array.from({ length: PHRASE_WORDS }, () => ''));
	const problem = $derived(flow.kit ? copies.error || flow.error : '');
	const canLeave = $derived(setupFailed || copies.failures >= DOWNLOAD_ATTEMPTS);

	function show(next: 'words' | 'blocked') {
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

	onDestroy(() => flow.forgetWords());

	function download() {
		flow.error = '';
		void copies.download(words, email);
	}

	async function activate() {
		if (!copies.pdf || opening) return;
		copies.error = '';
		if (await flow.activate()) await open();
		else if (flow.failed) setupFailed = true;
	}

	async function open() {
		if (opening) return;
		opening = true;
		clearPasswordReset();
		await goto(returnTo);
	}

	function later() {
		deferRecovery(accountId);
		return open();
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
		<AuthStep title={m.recovery_start_title()} {lede} width="wide" compact>
			<PhraseWords {words} revealed={!!flow.kit} label={m.recovery_start_phrase_label()}>
				{#snippet cover()}
					{#if flow.error}
						<Status tone="bad">{flow.error}</Status>
						<Button variant="neutral" size="sm" disabled={flow.working || opening} onclick={prepare}><Icon icon="sync" />{m.recovery_start_retry()}</Button>
						{#if flow.failed}
							<Button variant="neutral" size="sm" disabled={opening} onclick={later}>{m.recovery_start_file_later()}</Button>
						{/if}
					{:else if preparing.visible}
						<Status tone="busy">{progress}</Status>
					{/if}
				{/snippet}
			</PhraseWords>
			<Note>{m.recovery_start_warning()}</Note>
			<Button variant="outline" size="lg" block disabled={!flow.kit || flow.working || opening} onclick={download}>
				<Icon icon={copies.pdf ? 'check' : 'download'} size={17} />{m.recovery_start_way_pdf()}
			</Button>
			<Status tone={problem ? 'bad' : 'hint'} reserve="tall">
				{problem || (copies.pdf ? m.recovery_start_downloaded() : m.recovery_start_phrase_note())}
			</Status>
			<AuthPrimary disabled={!copies.pdf} busy={copies.pdf && (flow.working || opening)} busyLabel={m.settings_ceremony_recovery_saving()} onclick={activate}>
				{m.common_continue()}
			</AuthPrimary>
			{#if flow.kit && canLeave}
				<p class="af-row" transition:unfold>
					<Button variant="linkMuted" disabled={flow.working || opening} onclick={later}>{m.recovery_start_file_later()}</Button>
				</p>
			{/if}
		</AuthStep>
	{:else}
		<AuthStep title={m.recovery_start_blocked_title()} lede={m.recovery_start_blocked_lede()} width="wide">
			<AuthPrimary busy={opening} busyLabel={m.common_loading()} onclick={later}>{m.common_continue()}</AuthPrimary>
			<p class="af-row"><Button variant="linkMuted" disabled={flow.working || opening} onclick={prepare}>{m.recovery_start_retry()}</Button></p>
		</AuthStep>
	{/if}
</AuthShell>
