<script lang="ts">
	import * as RadioGroup from '$core/components/ui/radio-group';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '$core/components/Icon.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { cancelSubscription, resumeSubscription, changePlan } from '$core/api/billing';
	import { entryPointVisible } from './downgrade';
	import { fmt } from './dates';
	import type { LifecycleContext, RetentionOffer } from './types';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import { m } from '$paraglide/messages.js';
	import { announce } from '$core/announce';
	import Rich from '$core/i18n/Rich.svelte';

	let { ctx, offer = 'cheaper' }: { ctx: LifecycleContext; offer?: RetentionOffer } = $props();

	const slot = $derived(page.params.slot ?? '0');
	const paidThrough = $derived(
		billing.subscription?.currentPeriodEnd ? new Date(billing.subscription.currentPeriodEnd) : ctx.now
	);
	const showOffer = $derived(offer === 'cheaper');
	const canMoveToFree = $derived(entryPointVisible(billing.subscription));

	const REASONS: { id: string; label: () => string }[] = [
		{ id: 'too_expensive', label: m.lc_cancel_reason_too_expensive },
		{ id: 'not_using', label: m.lc_cancel_reason_not_using },
		{ id: 'missing_feature', label: m.lc_cancel_reason_missing_feature },
		{ id: 'switching', label: m.lc_cancel_reason_switching },
		{ id: 'break', label: m.lc_cancel_reason_break },
		{ id: 'other', label: m.lc_cancel_reason_other }
	];

	let step = $state(0);
	let reason = $state<string | null>(null);
	let clicks = $state(0);
	let busy = $state(false);
	const bump = () => (clicks += 1);

	let toast = $state<string | null>(null);
	let toastTimer: ReturnType<typeof setTimeout> | null = null;
	function flash(message: string) {
		toast = message;
		announce(message);
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = setTimeout(() => (toast = null), 2600);
	}

	function show(next: number) {
		advance(() => (step = next));
	}

	function toConfirm() {
		bump();
		show(showOffer ? 1 : 2);
	}

	async function confirmCancel() {
		if (busy) return;
		busy = true;
		try {
			await cancelSubscription();
			await billing.refresh();
			if (auth.accountId) await auth.loadProfile(auth.accountId);
			bump();
			show(3);
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			flash(m.lc_cancel_failed());
		} finally {
			busy = false;
		}
	}

	async function keepPlan(message: string) {
		if (busy) return;
		busy = true;
		try {
			if (billing.subscription?.cancelAtPeriodEnd) await resumeSubscription();
			await billing.refresh();
			if (auth.accountId) await auth.loadProfile(auth.accountId);
			flash(message);
			void goto(`/u/${slot}/mail/inbox`);
		} catch {
			flash(m.lc_cancel_update_failed());
		} finally {
			busy = false;
		}
	}

	async function acceptCheaper() {
		if (busy) return;
		busy = true;
		try {
			await changePlan({ planCode: 'personal' });
			await billing.refresh();
			flash(m.lc_cancel_moved_personal());
			void goto(`/u/${slot}/mail/inbox`);
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			flash(m.lc_cancel_switch_failed());
		} finally {
			busy = false;
		}
	}
</script>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}
{#snippet mono(text: string)}<span class="mono">{text}</span>{/snippet}

{#snippet doneLede()}<Rich text={m.lc_cancel_done_paid({ date: fmt.med(paidThrough) })} tags={{ b: bold }} />{/snippet}

{#if step === 0}
	<AuthStep title={m.lc_cancel_survey_title()} lede={m.lc_cancel_survey_intro()} width="wide" gate="half" onsubmit={toConfirm}>
		<RadioGroup.Root class="lc-survey" bind:value={() => reason ?? '', (next) => (reason = next || null)} aria-label={m.lc_cancel_survey_title()}>
			{#each REASONS as r (r.id)}
				<label class="lc-survey-opt"><RadioGroup.Item value={r.id} /><span>{r.label()}</span></label>
			{/each}
		</RadioGroup.Root>
		<AuthPrimary type="submit">{m.common_continue()}</AuthPrimary>
		<p class="af-fine"><Rich text={m.lc_cancel_survey_legal()} tags={{ b: bold }} /></p>
	</AuthStep>
{:else if step === 1}
	<AuthStep title={m.lc_cancel_offer_title()} width="wide" gate="half">
		<dl class="af-tips">
			<div><dt>{m.lc_cancel_offer_heading()}</dt><dd>{m.lc_cancel_offer_body()}</dd></div>
		</dl>
		<AuthPrimary {busy} busyLabel={m.lc_cancel_offer_accept()} onclick={acceptCheaper}>{m.lc_cancel_offer_accept()}</AuthPrimary>
		{#if canMoveToFree}
			<Button variant="outline" size="lg" block href={`/u/${slot}/lifecycle/downgrade`}>{m.lc_cancel_offer_free()}</Button>
		{/if}
		<p class="af-row"><Button variant="linkMuted" onclick={() => (bump(), show(2))}>{m.lc_cancel_offer_decline()}</Button></p>
	</AuthStep>
{:else if step === 2}
	<AuthStep title={m.lc_cancel_confirm_title()} lede={m.lc_cancel_confirm_intro()} width="wide" gate="half">
		<dl class="af-tips">
			<div><dt>{fmt.med(paidThrough)}</dt><dd><Rich text={m.lc_cancel_confirm_paid()} tags={{ b: bold }} /></dd></div>
			<div><dt>{m.lc_cancel_confirm_then_read_only()}</dt><dd><Rich text={m.lc_cancel_confirm_read_only()} tags={{ b: bold }} /></dd></div>
			<div><dt>{m.lc_cancel_confirm_months_later()}</dt><dd><Rich text={m.lc_cancel_confirm_kept()} tags={{ b: bold }} /></dd></div>
		</dl>
		<AuthPrimary variant="dangerSolid" disabled={busy} onclick={confirmCancel}>{m.lc_cancel_confirm_submit()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={busy} onclick={() => show(showOffer ? 1 : 0)}>{m.common_back()}</Button></p>
		<p class="af-fine">{m.lc_cancel_confirm_legal()}</p>
	</AuthStep>
{:else}
	<AuthStep title={m.lc_cancel_done_title()} lede={doneLede} width="wide">
		<Note icon="inbox"><Rich text={m.lc_cancel_done_email({ email: ctx.email })} tags={{ email: mono }} /></Note>
		<AuthPrimary onclick={() => goto(`/u/${slot}/mail/inbox`)}>{m.lc_back_to_your_mailbox()}</AuthPrimary>
		<p class="af-row"><Button variant="link" disabled={busy} onclick={() => keepPlan(m.lc_cancel_plan_kept())}>{m.lc_cancel_done_keep()}</Button></p>
		<p class="af-fine">{m.lc_cancel_done_clicks({ count: clicks })}</p>
	</AuthStep>
{/if}

{#if toast}
	<div class="lc-toast"><Icon icon="check" size={16} />{toast}</div>
{/if}
