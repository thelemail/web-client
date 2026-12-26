<script lang="ts">
	import { Progress } from '$core/components/ui/progress';
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import { productHost } from '$core/products';
	import Rich from '$core/i18n/Rich.svelte';
	import { Button } from '$core/components/ui/button';
	import { localForkPath } from '$core/fork';
	import { auth } from '$core/stores/auth.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { m } from '$paraglide/messages.js';
	import { HandoffError } from './begin';
	import { completeHandoff, takeCallbackFragment } from './complete';
	import { handBack, inAuthTab, leaveAuthTab } from './tab';

	const CLOSE_AFTER = 3;

	const fragment = takeCallbackFragment();
	let error = $state<string | null>(null);
	let phase = $state<'working' | 'counting' | 'stayed'>('working');
	let left = $state(CLOSE_AFTER);
	let address = $state('');
	let ticker: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		void run();
	});

	onDestroy(stopTicker);

	function stopTicker() {
		if (ticker) clearInterval(ticker);
		ticker = null;
	}

	function closeTab() {
		stopTicker();
		window.close();
		setTimeout(() => {
			if (!window.closed) advance(() => (phase = 'stayed'));
		}, 300);
	}

	function stay() {
		stopTicker();
		advance(() => (phase = 'stayed'));
	}

	function countDown() {
		left = CLOSE_AFTER;
		advance(() => (phase = 'counting'));
		ticker = setInterval(() => {
			left -= 1;
			if (left <= 0) closeTab();
		}, 1000);
	}

	async function run() {
		if (!fragment) {
			error = m.handoff_failed();
			return;
		}
		try {
			const done = await completeHandoff(fragment);
			if (inAuthTab()) {
				leaveAuthTab();
				await auth.loadProfile(done.accountId).catch(() => undefined);
				address = accounts.byId(done.accountId)?.email || auth.emailFor(done.accountId) || '';
				const path = localForkPath(done.route, done.slot);
				if (await handBack({ accountId: done.accountId, path, ...(address ? { email: address } : {}) })) {
					countDown();
					return;
				}
			}
			auth.activate(done.accountId);
			await goto(localForkPath(done.route, done.slot), { replace: true });
		} catch (err) {
			leaveAuthTab();
			const code = err instanceof HandoffError ? err.code : '';
			if (code === 'account') error = m.handoff_wrong_account();
			else if (code === 'head_refused') error = m.account_head_refused_body();
			else error = m.handoff_failed();
		}
	}
</script>

{#snippet account(_: string)}<span class="mono">{address}</span>{/snippet}
{#snippet count(_: string)}<span class="tabnum">{left}</span>{/snippet}

{#snippet doneLede()}
	<Rich text={address ? m.handoff_tab_done_sentence() : m.handoff_tab_done_plain()} tags={{ account, count }} />
{/snippet}
{#snippet stayedLede()}
	{#if address}<Rich text={m.handoff_tab_stayed_sentence()} tags={{ account }} />{:else}{m.handoff_tab_stayed_plain()}{/if}
{/snippet}

<AuthShell strip={false}>
	{#if error}
		<AuthStep title={m.handoff_title()} lede={error} gate="closed" alert>
			<AuthPrimary href="/">{m.handoff_restart()}</AuthPrimary>
		</AuthStep>
	{:else if phase === 'counting'}
		<AuthStep title={m.handoff_tab_done_title()} lede={doneLede}>
			<Progress aria-hidden="true" value={CLOSE_AFTER - left + 1} max={CLOSE_AFTER} />
			<p class="af-fine">{m.handoff_tab_closes()}</p>
			<AuthPrimary onclick={closeTab}>{m.handoff_tab_go_now()}</AuthPrimary>
			<p class="af-row"><Button variant="linkMuted" onclick={stay}>{m.handoff_tab_stay()}</Button></p>
		</AuthStep>
	{:else if phase === 'stayed'}
		<AuthStep title={m.handoff_tab_done_title()} lede={stayedLede}>
			<AuthPrimary variant="neutral" onclick={closeTab}>{m.handoff_tab_close()}</AuthPrimary>
		</AuthStep>
	{:else}
		<HandoffCard title={m.handoff_finish_title()} lede={m.handoff_finish_lede()} from={productHost('auth')} to={location.host} secure="from" />
	{/if}
</AuthShell>

<style>
	.tabnum {
		font-variant-numeric: tabular-nums;
	}
</style>
