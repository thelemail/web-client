<script lang="ts">
	import LoadState from '$core/components/LoadState.svelte';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { onMount } from 'svelte';
	import { platform } from '$platform';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import PlanStep from '$core/auth/PlanStep.svelte';
	import { findPlan, selectionForCode, subscriptionPlanLabel, type PlanSelection } from '$core/auth/plans';
	import { changePlan, createCheckoutSession, type PlanCode } from '$core/api/billing';
	import { billing } from '$core/stores/billing.svelte';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import { entryPointVisible } from '$core/lifecycle/downgrade';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';

	let { data } = $props();

	let sel = $state<PlanSelection>({ product: 'personal', tier: null, seats: 3, period: 'year' });
	let busy = $state(false);
	let checkoutError = $state<string | null>(null);
	let canceledNotice = $state(page.url.searchParams.get('canceled') === '1');
	let switched = $state(false);
	let ready = $state(false);

	const slot = $derived(data.slot);
	const sub = $derived(billing.subscription);
	const isOwner = $derived(workspaces.isOwner(auth.accountId));
	const isFree = $derived(billing.isFree);
	const alreadyActive = $derived(sub?.status === 'active' && !isFree);
	const paymentProblem = $derived(sub?.status === 'past_due');
	const canMoveToFree = $derived(isOwner && entryPointVisible(sub));

	onMount(() => {
		void billing.ensureCatalog();
		void (async () => {
			try {
				const fresh = await billing.refresh();
				if (!workspaces.workspace) {
					await workspaces.load(auth.accountId);
				}
				if (fresh?.status === 'active' && fresh.planCode) {
					const current = selectionForCode(
						fresh.planCode,
						Math.max(fresh.seats ?? 3, 3),
						fresh.interval ?? 'year'
					);
					if (current) {
						sel = current;
						return;
					}
				}
				const wsType = workspaces.workspace?.type;
				if (wsType && !sel.tier && sel.product !== wsType) {
					sel = { ...sel, product: wsType };
				}
			} finally {
				ready = true;
			}
		})();
	});

	function planCodeFor(selection: PlanSelection): PlanCode | null {
		const { tier } = findPlan(selection);
		if (!tier) return null;
		return tier.id.replace(/-/g, '_') as PlanCode;
	}

	const selectionChanged = $derived.by(() => {
		if (!sub || sub.status !== 'active') return true;
		const code = planCodeFor(sel);
		if (!code) return false;
		if (code !== sub.planCode) return true;
		if (sel.period !== (sub.interval ?? 'year')) return true;
		const { product } = findPlan(sel);
		return product.perMailbox ? sel.seats !== (sub.seats ?? sel.seats) : false;
	});

	async function switchPlan() {
		if (busy) return;
		const planCode = planCodeFor(sel);
		if (!planCode) return;
		if (!selectionChanged) {
			checkoutError = m.billing_choose_already_current();
			return;
		}
		busy = true;
		checkoutError = null;
		try {
			const { product } = findPlan(sel);
			await changePlan({
				planCode,
				interval: sel.period,
				seats: product.perMailbox ? sel.seats : undefined
			});
			await billing.refresh();
			await workspaces.load(auth.accountId);
			advance(() => (switched = true));
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			checkoutError =
				err instanceof Error ? err.message : m.billing_choose_switch_failed();
		} finally {
			busy = false;
		}
	}

	async function startCheckout() {
		if (busy) return;
		const planCode = planCodeFor(sel);
		if (!planCode) return;
		busy = true;
		checkoutError = null;
		canceledNotice = false;
		try {
			const fresh = await billing.refresh();
			if (fresh?.entitled && fresh.planCode !== 'free') {
				await goto(`/u/${slot}/mail/inbox`);
				return;
			}
			const { product } = findPlan(sel);
			if (workspaces.workspace && workspaces.workspace.type !== product.id) {
				await workspaces.changeType({ type: product.id });
			}
			const origin = platform.returnOrigin();
			const { url } = await createCheckoutSession({
				planCode,
				interval: sel.period,
				seats: product.perMailbox ? sel.seats : undefined,
				successUrl: `${origin}/u/${slot}/billing/return`,
				cancelUrl: `${origin}/u/${slot}/billing/choose?canceled=1`
			});
			platform.openExternal(url);
		} catch (err) {
			busy = false;
			checkoutError =
				err instanceof Error ? err.message : m.billing_choose_checkout_failed();
		}
	}

	async function signOut() {
		const id = auth.accountId;
		if (id) await auth.logoutAccount(id);
		await goto('/login');
	}
</script>

<svelte:head>
	<title>{m.billing_choose_page_title()}</title>
</svelte:head>

{#snippet signOutFoot()}
	<p class="account-switch">
		<span>{m.billing_choose_signed_in_as({ email: auth.email ?? m.billing_choose_this_account() })}</span>
		<Button variant="link" onclick={signOut}>{m.billing_choose_sign_out()}</Button>
	</p>
{/snippet}
{#snippet bold(text: string)}<b>{text}</b>{/snippet}
{#snippet switchedLede()}
	{#if sub?.planCode}
		<Rich text={m.billing_choose_switched_plan({ plan: subscriptionPlanLabel(billing.plan, sub) ?? '' })} tags={{ b: bold }} />
	{:else}
		{m.billing_choose_switched_generic()}
	{/if}
{/snippet}

<AuthShell>
	{#if platform.billing === 'handoff'}
		<AuthStep title={m.billing_choose_handoff_title()} lede={m.billing_choose_handoff_body()} gate="half">
			<AuthPrimary onclick={() => platform.openExternal(`${platform.returnOrigin()}/u/${slot}/billing/choose`)}>{m.billing_choose_handoff_open()}</AuthPrimary>
			<p class="af-row"><Button variant="link" onclick={() => billing.refresh()}>{m.billing_choose_handoff_done()}</Button></p>
		</AuthStep>
	{:else if !ready}
		<LoadState kind="loading" label={m.common_loading()} rows={3} />
	{:else if switched}
		<AuthStep title={m.billing_choose_switched_title()} lede={switchedLede}>
			<AuthPrimary href={`/u/${slot}/mail/inbox`}>{m.billing_open_mailbox()}</AuthPrimary>
			{@render signOutFoot()}
		</AuthStep>
	{:else if alreadyActive && !isOwner}
		<AuthStep title={m.billing_choose_member_active_title()} lede={m.billing_choose_member_active_body()}>
			<AuthPrimary href={`/u/${slot}/mail/inbox`}>{m.billing_open_mailbox()}</AuthPrimary>
			{@render signOutFoot()}
		</AuthStep>
	{:else if alreadyActive}
		<PlanStep
			bind:sel
			heading={m.billing_choose_change_heading()}
			ctaVerb={m.billing_choose_change_cta()}
			busyLabel={m.billing_choose_change_busy()}
			{busy}
			error={checkoutError}
			onNext={switchPlan}
		>
			{@render signOutFoot()}
		</PlanStep>
	{:else if paymentProblem}
		<AuthStep title={m.billing_choose_past_due_title()} lede={m.billing_choose_past_due_body()} gate="half">
			<AuthPrimary href={`/u/${slot}/settings/account`}>{m.billing_choose_past_due_settings()}</AuthPrimary>
			{#if canMoveToFree}
				<p class="af-row"><Button variant="link" href={`/u/${slot}/lifecycle/downgrade`}>{m.billing_choose_move_to_free()}</Button></p>
			{/if}
			{@render signOutFoot()}
		</AuthStep>
	{:else if !isOwner && workspaces.workspace}
		<AuthStep title={m.billing_choose_member_pending_title()} lede={m.billing_choose_member_pending_body()} gate="half">
			{@render signOutFoot()}
		</AuthStep>
	{:else}
		<PlanStep
			bind:sel
			heading={isFree ? m.billing_choose_upgrade_heading() : m.billing_choose_activate_heading()}
			ctaVerb={m.billing_choose_checkout_cta()}
			{busy}
			notice={canceledNotice ? m.billing_choose_canceled_notice() : null}
			error={checkoutError}
			onNext={startCheckout}
		>
			{@render signOutFoot()}
		</PlanStep>
	{/if}
</AuthShell>
