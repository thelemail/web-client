<script lang="ts">
	import { i18n } from '$core/i18n/locale.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import { cancelDeletion } from '$core/api/deletion';
	import { auth } from '$core/stores/session.svelte';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';

	let { accountId, onKept, onSignedOut }: { accountId: string; onKept: () => Promise<unknown>; onSignedOut: () => Promise<unknown> } = $props();

	let busy = $state(false);
	let cancelError = $state<string | null>(null);

	const deletion = $derived(auth.deletionFor(accountId));

	const fmt = $derived(new Intl.DateTimeFormat(i18n.tag, { dateStyle: 'long' }));
	const requestedLabel = $derived(deletion ? fmt.format(new Date(deletion.requestedAt)) : '');
	const purgeLabel = $derived(deletion ? fmt.format(new Date(deletion.purgeAt)) : '');
	const daysLeft = $derived.by(() => {
		if (!deletion) return 0;
		return Math.max(0, Math.ceil((new Date(deletion.purgeAt).getTime() - Date.now()) / 86_400_000));
	});

	async function keepAccount() {
		if (busy) return;
		busy = true;
		cancelError = null;
		try {
			await cancelDeletion(accountId);
			await auth.loadProfile(accountId);
			await onKept();
		} catch (err) {
			console.warn('deletion: cancel failed', err);
			cancelError = m.lc_deletion_cancel_failed();
			busy = false;
		}
	}

	async function signOut() {
		await auth.logoutAccount(accountId);
		await onSignedOut();
	}
</script>

<svelte:head>
	<title>{m.lc_page_title_deletion()}</title>
</svelte:head>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}

{#snippet lede()}
	<Rich
		text={daysLeft > 0
			? m.lc_deletion_body_days({ count: daysLeft, requested: requestedLabel, purge: purgeLabel })
			: m.lc_deletion_body({ requested: requestedLabel, purge: purgeLabel })}
		tags={{ b: bold }}
	/>
{/snippet}

<AuthShell>
	<AuthStep title={m.lc_deletion_title()} {lede} width="wide" gate="ajar">
		<p class="af-fine">{m.lc_deletion_deactivated()}</p>
		{#if cancelError}<FormError>{cancelError}</FormError>{/if}
		<AuthPrimary {busy} busyLabel={m.lc_deletion_restoring()} onclick={keepAccount}>{m.lc_deletion_keep()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={busy} onclick={signOut}>{m.lc_deletion_sign_out()}</Button></p>
	</AuthStep>
</AuthShell>
