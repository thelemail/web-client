<script lang="ts">
	import { goto } from '$app/navigation';
	import { platform } from '$platform';
	import { page } from '$app/state';
	import { auth } from '$core/stores/auth.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { createCheckoutSession, createBillingPortalSession } from '$core/api/billing';
	import { ApiCallError } from '$core/api/types';
	import { eur, planTotal, selectionForCode, type BillingPeriod } from '$core/auth/plans';
	import { fmt } from './dates';
	import type { LifecycleContext, ReactivationPlan } from './types';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import { OptionTiles } from '$core/components/ui/option-tiles';
	import { Segmented } from '$core/components/ui/segmented';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';

	let { ctx }: { ctx: LifecycleContext } = $props();

	const slot = $derived(page.params.slot ?? '0');
	const RE_PLANS: ReactivationPlan[] = $derived([
		{
			id: 'personal',
			name: m.lc_restore_plan_personal(),
			gb: 15,
			framing: m.lc_restore_framing_personal(),
			rows: [
				[m.lc_restore_row_mailboxes(), '1'],
				[m.lc_restore_row_storage(), m.lc_restore_gb({ gb: 15 })],
				[m.lc_restore_row_custom_domains(), '1']
			]
		},
		{
			id: 'personal_plus',
			name: m.lc_restore_plan_personal_plus(),
			gb: 50,
			framing: m.lc_restore_framing_personal_plus(),
			rows: [
				[m.lc_restore_row_mailboxes(), '1'],
				[m.lc_restore_row_storage(), m.lc_restore_gb({ gb: 50 })],
				[m.lc_restore_row_custom_domains(), '3']
			]
		},
		{
			id: 'family',
			name: m.lc_restore_plan_family(),
			gb: 60,
			badge: m.lc_restore_badge_your_plan(),
			framing: m.lc_restore_framing_family(),
			rows: [
				[m.lc_restore_row_mailboxes(), m.lc_restore_up_to({ count: 6 })],
				[m.lc_restore_row_storage(), m.lc_restore_gb_pooled({ gb: 60 })],
				[m.lc_restore_row_custom_domains(), '2']
			]
		},
		{
			id: 'business',
			name: m.lc_restore_plan_business(),
			gb: 100,
			framing: m.lc_restore_framing_business(),
			rows: [
				[m.lc_restore_row_mailboxes(), m.lc_restore_per_seat()],
				[m.lc_restore_row_storage(), m.lc_restore_gb_each({ gb: 100 })],
				[m.lc_restore_row_custom_domains(), m.lc_restore_up_to({ count: 10 })]
			]
		}
	]);

	const stored = $derived(ctx.plan.mailboxGB);
	const locked = (p: ReactivationPlan) => p.gb < stored;

	let tier = $state<string>('family');
	let step = $state(0);
	let busy = $state(false);
	let notice = $state<string | null>(null);

	const effectiveTier = $derived.by(() => {
		const chosen = RE_PLANS.find((p) => p.id === tier);
		if (chosen && !locked(chosen)) return tier;
		return (RE_PLANS.find((p) => !locked(p)) ?? RE_PLANS[2]).id;
	});
	const sel = $derived(RE_PLANS.find((p) => p.id === effectiveTier) ?? RE_PLANS[2]);

	let period = $state<BillingPeriod>('year');
	const monthly = $derived(period === 'month');
	const periodWord = $derived(monthly ? m.lc_restore_period_month() : m.lc_restore_period_year());

	function priceOf(plan: ReactivationPlan): number {
		const selection = selectionForCode(plan.id, 1, period);
		return selection ? planTotal(selection) : 0;
	}
	const selPrice = $derived(priceOf(sel));

	async function pay() {
		if (busy) return;
		busy = true;
		notice = null;
		try {
			const sub = billing.subscription;
			if (sub?.entitled) {
				await enterMailbox();
				return;
			}
			const origin = platform.returnOrigin();
			if (sub?.status === 'past_due') {
				const { url } = await createBillingPortalSession({
					returnUrl: `${origin}/u/${slot}/billing/return`
				});
				platform.openExternal(url);
				return;
			}
			const { url } = await createCheckoutSession({
				planCode: sel.id,
				interval: period,
				successUrl: `${origin}/u/${slot}/billing/return`,
				cancelUrl: `${origin}/u/${slot}/lifecycle/restore`
			});
			platform.openExternal(url);
		} catch (err) {
			if (err instanceof ApiCallError && err.status === 409) {
				await enterMailbox();
				return;
			}
			busy = false;
			notice = restoreErrorMessage(err);
		}
	}
	function restoreErrorMessage(err: unknown): string {
		if (err instanceof ApiCallError) {
			if (err.status === 402) return m.lc_restore_error_managed_elsewhere();
			if (err.status === 404) return m.lc_restore_error_no_payment_method();
			const message = err.envelope?.error?.message;
			if (message) return message;
		}
		return m.lc_restore_error_generic();
	}
	async function enterMailbox() {
		if (auth.accountId) await auth.loadProfile(auth.accountId);
		void goto(`/u/${slot}/mail/inbox`);
	}
</script>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}

{#if step === 0}
	<AuthStep title={m.lc_restore_choose_title()} lede={m.lc_restore_choose_intro()} width="plan" gate="half">
		<Note icon="stack"><Rich text={m.lc_restore_stored({ gb: stored })} tags={{ b: bold }} /></Note>
		<Segmented
			class="af-period"
			bind:value={period}
			options={[
				{ value: 'year', label: m.lc_restore_period_annual() },
				{ value: 'month', label: m.lc_restore_period_monthly() }
			]}
			aria-label={m.lc_restore_period_label()}
		/>
		<OptionTiles
			columns={2}
			aria-label={m.lc_restore_choose_title()}
			value={effectiveTier}
			onValueChange={(id) => (tier = id)}
			options={RE_PLANS.map((p) => ({ value: p.id, title: p.name, badge: p.badge, disabled: locked(p) }))}
		>
			{#snippet tile(option)}
				{@const p = RE_PLANS.find((x) => x.id === option.value)!}
				<span class="af-plan">
					<span class="af-price">{eur(priceOf(p))} <small>{m.lc_restore_per_period({ period: periodWord })}</small></span>
					<span>{p.framing}</span>
					<span class="af-plan-rows">
						{#each p.rows as [k, v] (k)}<span>{k} <b>{v}</b></span>{/each}
					</span>
					{#if locked(p)}<span>{m.lc_restore_lock_note({ stored, gb: p.gb })}</span>{/if}
				</span>
			{/snippet}
		</OptionTiles>
		<AuthPrimary onclick={() => advance(() => (step = 1))}>
			{m.lc_restore_continue({ plan: sel.name, price: eur(selPrice), period: periodWord })}
		</AuthPrimary>
		<p class="af-fine">{m.lc_restore_legal()}</p>
	</AuthStep>
{:else if step === 1}
	<AuthStep title={m.lc_restore_confirm_title()} width="wide" gate="half">
		<div class="af-order">
			<div>
				<b>{m.lc_restore_plan_name({ plan: sel.name })}</b>
				<Button variant="link" disabled={busy} onclick={() => advance(() => (step = 0))}>{m.lc_restore_change()}</Button>
			</div>
			<div>
				<span>{monthly ? m.lc_restore_billed_monthly({ gb: stored }) : m.lc_restore_billed_yearly({ gb: stored })}</span>
				<b>{m.lc_restore_price_period({ price: eur(selPrice), period: periodWord })}</b>
			</div>
		</div>
		<Note icon="secure"><b>{m.lc_restore_checkout_title()}</b> {m.lc_restore_checkout_detail()}</Note>
		{#if notice}<FormError>{notice}</FormError>{/if}
		<AuthPrimary {busy} busyLabel={m.lc_restore_busy()} onclick={pay}>{m.lc_restore_pay({ price: eur(selPrice) })}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={busy} onclick={() => advance(() => (step = 0))}>{m.common_back()}</Button></p>
		<p class="af-fine">{m.lc_restore_instant()}</p>
	</AuthStep>
{:else}
	<AuthStep title={m.lc_restore_welcome_title()} lede={m.lc_restore_welcome_intro()} width="wide">
		<Note icon="inbox">
			{#if ctx.cameFromSuspended}
				<Rich text={m.lc_restore_truth_returned({ date: fmt.med(ctx.dates.suspend) })} tags={{ b: bold }} />
			{:else}
				<Rich text={m.lc_restore_truth_arrived()} tags={{ b: bold }} />
			{/if}
		</Note>
		<Note icon="scheduled"><Rich text={m.lc_restore_truth_scheduled()} tags={{ b: bold }} /></Note>
		<Note icon="notifications"><Rich text={m.lc_restore_truth_newsletters()} tags={{ b: bold }} /></Note>
		<AuthPrimary onclick={enterMailbox}>{m.lc_restore_enter_mailbox()}</AuthPrimary>
	</AuthStep>
{/if}
