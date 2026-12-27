<script lang="ts">
	import type { Snippet } from 'svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import {
		PRODUCTS,
		MIN_SEATS,
		MAX_SEATS,
		findPlan,
		planTotal,
		annualSavingPercent,
		eur,
		pricePerPeriod,
		type BillingPeriod,
		type PlanSelection,
		type PlanTier,
		type ProductId
	} from '$core/auth/plans';
	import { Button } from '$core/components/ui/button';
	import { OptionTiles } from '$core/components/ui/option-tiles';
	import { Segmented } from '$core/components/ui/segmented';
	import { Stepper } from '$core/components/ui/stepper';
	import { m } from '$paraglide/messages.js';

	let {
		sel = $bindable(),
		steps,
		onBack,
		onNext,
		heading,
		ctaVerb,
		busy = false,
		busyLabel,
		error = null,
		notice = null,
		links,
		children
	}: {
		sel: PlanSelection;
		steps?: { total: number; current: number };
		onBack?: () => void;
		onNext: () => void;
		heading?: string;
		ctaVerb?: string;
		busy?: boolean;
		busyLabel?: string;
		error?: string | null;
		notice?: string | null;
		links?: Snippet;
		children?: Snippet;
	} = $props();

	const headingText = $derived(heading ?? m.auth_plan_heading());
	const ctaText = $derived(ctaVerb ?? m.auth_plan_cta_continue_payment());
	const busyText = $derived(busyLabel ?? m.auth_preparing_checkout());

	const product = $derived(findPlan(sel).product);
	const tier = $derived(findPlan(sel).tier);
	const total = $derived(planTotal(sel));
	const monthly = $derived(sel.period === 'month');

	function pickProduct(id: ProductId) {
		sel = { ...sel, product: id, tier: null };
	}
	function pickTier(id: string) {
		sel = { ...sel, tier: id };
	}
	function pickPeriod(period: BillingPeriod) {
		sel = { ...sel, period };
	}

	function perMonth(t: PlanTier): number {
		return monthly ? t.prices.month : t.prices.year / 12;
	}
	function chargeNote(t: PlanTier): string {
		if (monthly) return m.auth_plan_charge_monthly();
		return product.perMailbox
			? m.auth_plan_charge_yearly_per_mailbox({ price: eur(t.prices.year) })
			: m.auth_plan_charge_yearly({ price: eur(t.prices.year) });
	}
	function savingNote(t: PlanTier): string {
		return product.perMailbox
			? m.auth_plan_saving_per_mailbox({
					price: eur(t.prices.year),
					percent: annualSavingPercent(t)
				})
			: m.auth_plan_saving({ price: eur(t.prices.year), percent: annualSavingPercent(t) });
	}
</script>

<AuthStep title={headingText} lede={product.tagline} width="plan" {steps} gate="half">
	{#if notice}<Note>{notice}</Note>{/if}
	<Segmented
		block
		size="md"
		value={product.id}
		options={PRODUCTS.map((p) => ({ value: p.id, label: p.name }))}
		onValueChange={pickProduct}
		aria-label={m.auth_plan_product_group()}
	/>
	<Segmented
		class="af-period"
		value={sel.period}
		options={[
			{ value: 'year', label: m.auth_plan_period_annual() },
			{ value: 'month', label: m.auth_plan_period_monthly() }
		]}
		onValueChange={pickPeriod}
		aria-label={m.auth_plan_period_group()}
	/>
	{#if product.perMailbox}
		<div class="af-seats">
			<span>{m.auth_plan_seats_label()}</span>
			<Stepper
				bind:value={() => sel.seats, (seats) => (sel = { ...sel, seats })}
				min={MIN_SEATS}
				max={MAX_SEATS}
				label={m.auth_plan_seats_label()}
				less={m.auth_plan_seats_fewer()}
				more={m.auth_plan_seats_more()}
			/>
			<p class="af-fine">{m.auth_plan_seats_note({ min: MIN_SEATS })}</p>
		</div>
	{/if}
	<OptionTiles
		columns={2}
		aria-label={m.auth_plan_tier_group()}
		value={sel.tier ?? undefined}
		onValueChange={pickTier}
		options={product.tiers.map((t) => ({ value: t.id, title: t.name, badge: t.badge }))}
	>
		{#snippet tile(option)}
			{@const t = product.tiers.find((x) => x.id === option.value)!}
			<span class="af-plan">
				<span class="af-price">{eur(perMonth(t))} <small>{product.perMailbox ? m.auth_plan_per_mailbox_month() : m.auth_plan_per_month()}</small></span>
				{#if t.framing}<span>{t.framing}</span>{/if}
				<span>{chargeNote(t)}</span>
				{#if monthly}<span>{savingNote(t)}</span>{/if}
				{#if product.perMailbox}
					<span>{m.auth_plan_seats_total({
						count: sel.seats,
						total: pricePerPeriod(t.prices[sel.period] * sel.seats, sel.period)
					})}</span>
				{/if}
				<span class="af-plan-rows">
					{#each t.rows as [k, v] (k)}<span>{k} <b>{v}</b></span>{/each}
				</span>
			</span>
		{/snippet}
	</OptionTiles>
	<p class="af-fine">{product.bothLine}</p>
	{#if error}<FormError>{error}</FormError>{/if}
	<AuthPrimary disabled={!tier} {busy} busyLabel={busyText} onclick={onNext}>
		{tier
			? m.auth_plan_cta({ verb: ctaText, plan: tier.name, price: pricePerPeriod(total, sel.period) })
			: m.auth_plan_select_to_continue()}
	</AuthPrimary>
	{#if onBack || links}
		<p class="af-row">
			{#if onBack}<Button variant="linkMuted" disabled={busy} onclick={onBack}>{m.common_back()}</Button>{/if}
			{@render links?.()}
		</p>
	{/if}
	<p class="af-fine">{monthly ? m.auth_plan_legal_monthly() : m.auth_plan_legal_annual()}</p>
	{@render children?.()}
</AuthStep>
