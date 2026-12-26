<script lang="ts">
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { page } from '$app/state';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import { m } from '$paraglide/messages.js';
	import { auth } from '$core/stores/auth.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import { cancelDowngrade, getDowngradePreview, requestDowngrade } from '$core/api/billing';
	import ImpactList from './ImpactList.svelte';
	import {
		canConfirm,
		formatDay,
		ineligibleMessage,
		parseDowngradePreview,
		storeCancelRequired,
		storeStep,
		targetPlanName
	} from './downgrade';
	import type { DowngradePreview } from '$core/api/billing';

	const slot = $derived(page.params.slot ?? '0');
	const sub = $derived(billing.subscription);
	const planName = $derived(sub?.planCode ? planLabel(sub.planCode) : m.lc_downgrade_your_plan());
	const workspaceName = $derived(workspaces.workspace?.name ?? m.lc_downgrade_this_workspace());

	let preview = $state<DowngradePreview | null>(null);
	let loading = $state(true);
	let busy = $state(false);
	let notice = $state('');
	let done = $state(false);

	const target = $derived(targetPlanName(preview));
	const effective = $derived(formatDay(preview?.effectiveAt ?? sub?.currentPeriodEnd));
	const needsStore = $derived(storeCancelRequired(preview));
	const store = $derived(storeStep(sub));
	const confirmable = $derived(canConfirm(preview));
	const blocked = $derived(preview?.blocked === true);
	const ineligible = $derived(ineligibleMessage(preview, workspaceName));

	function planLabel(code: string): string {
		return code
			.split('_')
			.map((p) => p.charAt(0).toUpperCase() + p.slice(1))
			.join(' ');
	}

	$effect(() => {
		void load();
	});

	async function load() {
		try {
			preview = parseDowngradePreview(await getDowngradePreview());
		} catch {
			notice = m.lc_downgrade_load_failed();
		} finally {
			loading = false;
		}
	}

	async function confirm() {
		busy = true;
		notice = '';
		try {
			await requestDowngrade();
			await billing.refresh();
			if (auth.accountId) await auth.loadProfile(auth.accountId);
			advance(() => (done = true));
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			notice = m.lc_downgrade_schedule_failed();
		} finally {
			busy = false;
		}
	}

	async function keepPlan() {
		busy = true;
		notice = '';
		try {
			await cancelDowngrade();
			await billing.refresh();
			if (auth.accountId) await auth.loadProfile(auth.accountId);
			advance(() => (done = false));
			await load();
		} catch {
			notice = m.lc_downgrade_undo_failed();
		} finally {
			busy = false;
		}
	}
</script>

{#snippet toMailbox()}
	<AuthPrimary href={`/u/${slot}/mail/inbox`}>{m.lc_back_to_your_mailbox()}</AuthPrimary>
{/snippet}

{#if loading}
	<AuthStep title={m.lc_downgrade_loading_title()} width="plan" gate="half" />
{:else if done}
	<AuthStep
		title={m.lc_downgrade_done_title()}
		lede={effective ? m.lc_downgrade_done_on({ date: effective, plan: target }) : m.lc_downgrade_done_period_end({ plan: target })}
		width="plan"
	>
		<Note icon="inbox">{m.lc_downgrade_done_email({ email: auth.email ?? m.lc_downgrade_your_mailbox() })}</Note>
		{#if notice}<FormError>{notice}</FormError>{/if}
		{@render toMailbox()}
		<p class="af-row"><Button variant="link" disabled={busy} onclick={keepPlan}>{m.lc_downgrade_keep({ plan: planName })}</Button></p>
	</AuthStep>
{:else if ineligible}
	<AuthStep title={m.lc_downgrade_plan_for({ workspace: workspaceName })} lede={ineligible} width="plan" gate="half">
		{#if preview && preview.findings.length > 0}<ImpactList {preview} />{/if}
		{@render toMailbox()}
	</AuthStep>
{:else if preview}
	<AuthStep
		title={m.lc_downgrade_title()}
		lede={effective ? m.lc_downgrade_intro_on({ date: effective, plan: planName }) : m.lc_downgrade_intro_period_end({ plan: planName })}
		width="plan"
		gate="half"
	>
		<div class="af-order">
			<div><b>{m.lc_downgrade_from_to({ from: planName, to: target })}</b><b>€0</b></div>
			<div><span>{effective ? m.lc_downgrade_effective_on({ date: effective }) : m.lc_downgrade_effective_period_end()}</span></div>
		</div>
		<ImpactList {preview} />
		{#if needsStore && store}
			<ol class="af-numbered">
				<li>{m.lc_downgrade_store_step_turn_off({ store: store.label, plan: planName })}</li>
				<li>{m.lc_downgrade_store_step_confirm({ store: store.label })}</li>
			</ol>
			<Button variant="outline" size="lg" block href={store.url} target="_blank" rel="noopener noreferrer">
				{m.lc_downgrade_store_open({ store: store.label })}
			</Button>
		{/if}
		<dl class="af-tips">
			<div><dt>{m.lc_downgrade_staying_title({ plan: planName })}</dt><dd>{m.lc_downgrade_staying_body()}</dd></div>
		</dl>
		{#if blocked}<Note tone="bad">{m.lc_downgrade_blocked()}</Note>{/if}
		{#if notice}<FormError>{notice}</FormError>{/if}
		<AuthPrimary disabled={busy || !confirmable} onclick={confirm}>
			{effective ? m.lc_downgrade_confirm_on({ plan: target, date: effective }) : m.lc_downgrade_confirm({ plan: target })}
		</AuthPrimary>
		<p class="af-fine">{m.lc_downgrade_legal({ plan: planName })}</p>
	</AuthStep>
{:else}
	<AuthStep title={m.lc_downgrade_load_error_title()} lede={notice} width="plan" gate="closed">{@render toMailbox()}</AuthStep>
{/if}
