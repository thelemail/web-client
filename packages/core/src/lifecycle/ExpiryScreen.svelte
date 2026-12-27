<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import PersonalTimeline from './PersonalTimeline.svelte';
	import { lifecycle } from './lifecycle.svelte';
	import { markExpiryScreenShown } from '$core/api/lifecycle';
	import { auth } from '$core/stores/auth.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { entryPointVisible } from './downgrade';
	import type { LifecycleContext } from './types';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';

	let { ctx }: { ctx: LifecycleContext } = $props();

	const slot = $derived(page.params.slot ?? '0');
	const canMoveToFree = $derived(entryPointVisible(billing.subscription));

	let busy = $state(false);
	let failed = $state(false);

	async function leaveTo(path: string) {
		if (busy) return;
		busy = true;
		failed = false;
		try {
			await markExpiryScreenShown();
			if (auth.accountId) await auth.loadProfile(auth.accountId);
			await goto(path);
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}

	function choosePlan() {
		lifecycle.markRestoreOrigin('grace');
		void leaveTo(`/u/${slot}/lifecycle/restore`);
	}
	function downloadData() {
		void leaveTo(`/u/${slot}/lifecycle/export`);
	}
	function continueReadOnly() {
		void leaveTo(`/u/${slot}/mail/inbox`);
	}
	function moveToFree() {
		void leaveTo(`/u/${slot}/lifecycle/downgrade`);
	}
</script>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}

<AuthStep title={m.lc_expiry_title()} lede={m.lc_expiry_reassure({ count: ctx.retentionDays })} width="plan" gate="ajar">
	<PersonalTimeline {ctx} />
	<h2 class="af-head">{m.lc_expiry_changed_heading()}</h2>
	<Note icon="sent"><Rich text={m.lc_expiry_changed_sending()} tags={{ b: bold }} /></Note>
	<Note icon="reply"><b>{m.lc_expiry_changed_forwarding()}</b></Note>
	<Note icon="scheduled"><Rich text={m.lc_expiry_changed_scheduled()} tags={{ b: bold }} /></Note>
	{#if failed}<FormError>{m.lc_expiry_failed()}</FormError>{/if}
	<AuthPrimary disabled={busy} onclick={choosePlan}>{m.lc_expiry_choose_plan()}</AuthPrimary>
	<Button variant="outline" size="lg" block disabled={busy} onclick={downloadData}>{m.lc_download_my_data()}</Button>
	<p class="af-row">
		{#if canMoveToFree}<Button variant="link" disabled={busy} onclick={moveToFree}>{m.lc_expiry_move_to_free()}</Button>{/if}
		<Button variant="linkMuted" disabled={busy} onclick={continueReadOnly}>{m.lc_expiry_continue_read_only()}</Button>
	</p>
	<p class="af-fine">{m.lc_expiry_note()}</p>
</AuthStep>
