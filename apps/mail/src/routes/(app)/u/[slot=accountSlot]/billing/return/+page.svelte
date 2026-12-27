<script lang="ts">
	import { goto } from '$app/navigation';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { subscriptionPlanLabel } from '$core/auth/plans';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import FormError from '$core/auth/form/FormError.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';

	let { data } = $props();

	const slot = $derived(data.slot);
	let phase = $state<'confirming' | 'active' | 'slow'>('confirming');
	let polls = $state(0);
	let checking = $state(false);

	async function checkNow() {
		if (checking) return;
		checking = true;
		try {
			const sub = await billing.refresh();
			if (sub?.entitled && sub.planCode !== 'free') {
				advance(() => (phase = 'active'));
				void workspaces.load(auth.accountId);
			}
		} finally {
			checking = false;
		}
	}

	const planLabel = $derived(subscriptionPlanLabel(billing.plan, billing.subscription));

	$effect(() => {
		void billing.ensureCatalog();
	});

	$effect(() => {
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | null = null;

		const tick = async () => {
			if (cancelled) return;
			const sub = await billing.refresh();
			if (cancelled) return;
			if (sub?.entitled && sub.planCode !== 'free') {
				advance(() => (phase = 'active'));
				void workspaces.load(auth.accountId);
				return;
			}
			polls += 1;
			if (polls >= 45 && phase === 'confirming') {
				advance(() => (phase = 'slow'));
			}
			timer = setTimeout(tick, phase === 'slow' ? 10000 : 2000);
		};

		void tick();
		return () => {
			cancelled = true;
			if (timer) clearTimeout(timer);
		};
	});
</script>

<svelte:head>
	<title>{m.billing_return_page_title()}</title>
</svelte:head>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}

{#snippet activeLede()}
	{#if planLabel}
		<Rich text={m.billing_return_active_plan({ plan: planLabel })} tags={{ b: bold }} />
	{:else}
		{m.billing_return_active()}
	{/if}
{/snippet}

<AuthShell>
	{#if phase === 'active'}
		<AuthStep title={m.billing_return_active_title()} lede={activeLede}>
			<AuthPrimary onclick={() => goto(`/u/${slot}/mail/inbox`)}>{m.billing_open_mailbox()}</AuthPrimary>
		</AuthStep>
	{:else if phase === 'slow'}
		<AuthStep title={m.billing_return_slow_title()} lede={m.billing_return_slow_body()} gate="half">
			{#if billing.error && !checking}<FormError>{m.billing_return_check_failed()}</FormError>{/if}
			<AuthPrimary variant="neutral" busy={checking} busyLabel={m.common_loading()} onclick={checkNow}>{m.billing_return_check_again()}</AuthPrimary>
		</AuthStep>
	{:else}
		<AuthStep title={m.billing_return_confirming_title()} gate="half">
			<Status tone="busy">{m.billing_return_confirming_body()}</Status>
		</AuthStep>
	{/if}
</AuthShell>
