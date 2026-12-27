<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { Button } from '$core/components/ui/button';
	import AccountSwitch from '$core/auth/AccountSwitch.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { findPlan, planTotal, eur, pricePerPeriod, type PlanSelection } from '$core/auth/plans';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	let {
		address,
		sel,
		steps,
		submitting,
		error,
		onBack,
		onPay
	}: {
		address: string;
		sel: PlanSelection;
		steps: { total: number; current: number };
		submitting: boolean;
		error: string | null;
		onBack: () => void;
		onPay: () => void;
	} = $props();

	const product = $derived(findPlan(sel).product);
	const tier = $derived(findPlan(sel).tier);
	const total = $derived(planTotal(sel));
	const monthly = $derived(sel.period === 'month');
	const billed = $derived.by(() => {
		if (product.perMailbox) {
			return monthly ? m.auth_payment_seats_monthly({ count: sel.seats }) : m.auth_payment_seats_yearly({ count: sel.seats });
		}
		return monthly ? m.auth_payment_billed_monthly() : m.auth_payment_billed_yearly();
	});

	let accepted = $state(false);

	function pay() {
		if (submitting || !accepted) return;
		onPay();
	}
</script>

{#snippet addr(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet terms(t: string)}<a href="https://thelemail.com/terms" target="_blank" rel="noopener">{t}</a>{/snippet}
{#snippet privacy(t: string)}<a href="https://thelemail.com/privacy" target="_blank" rel="noopener">{t}</a>{/snippet}
{#snippet lede()}<Rich text={m.auth_payment_for({ address })} tags={{ addr }} />{/snippet}

<AuthStep title={m.auth_payment_heading()} {lede} width="wide" {steps} gate="half" onsubmit={pay}>
	<div class="af-order">
		<div>
			<b>{m.auth_payment_plan_name({ plan: tier ? tier.name : product.name })}</b>
			<Button variant="link" disabled={submitting} onclick={onBack}>{m.auth_payment_change()}</Button>
		</div>
		<div><span>{billed}</span><b>{pricePerPeriod(total, sel.period)}</b></div>
	</div>
	<Note icon="secure">{m.auth_payment_handoff()}</Note>
	<label class="af-tick">
		<Checkbox bind:checked={accepted} required />
		<span><Rich text={m.auth_payment_accept_terms()} tags={{ terms, privacy }} /></span>
	</label>
	{#if error}<FormError>{error}</FormError>{/if}
	<AuthPrimary type="submit" disabled={!accepted} busy={submitting} busyLabel={m.auth_preparing_checkout()}>
		{m.auth_payment_pay({ price: eur(total) })}
	</AuthPrimary>
	<p class="af-row"><Button variant="linkMuted" disabled={submitting} onclick={onBack}>{m.common_back()}</Button></p>
	<p class="af-fine">{m.auth_payment_card_note()} {monthly ? m.auth_payment_renews_monthly() : m.auth_payment_renews_yearly()}</p>
	<AccountSwitch />
</AuthStep>
