<script lang="ts">
	import { Button } from '$core/components/ui/button';
	import { onDestroy } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import Rich from '$core/i18n/Rich.svelte';
	import Status from './Status.svelte';
	import { m } from '$paraglide/messages.js';

	const SLOW_AFTER_MS = 10_000;

	let {
		title,
		lede,
		to,
		from = typeof window === 'undefined' ? '' : window.location.host,
		secure = 'to',
		status,
		retry
	}: {
		title: string;
		lede: string;
		to: string;
		from?: string;
		secure?: 'to' | 'from';
		status?: string | null;
		retry?: () => void;
	} = $props();

	let slow = $state(false);
	const timer = setTimeout(() => (slow = true), SLOW_AFTER_MS);
	onDestroy(() => clearTimeout(timer));
</script>

{#snippet host(t: string)}<b class="mono">{t}</b>{/snippet}

{#snippet sentence()}<Rich text={lede} tags={{ b: host }} />{/snippet}
{#snippet end(name: string, safe: boolean)}
	<span class="af-host">{#if safe}<Icon icon="secure" size={13} />{/if}{name}</span>
{/snippet}

<AuthStep {title} lede={sentence}>
	<div class="af-route" aria-hidden="true">
		{@render end(from, secure === 'from')}<Icon icon="arrow-right" size={15} />{@render end(to, secure === 'to')}
	</div>
	<div aria-live="polite" aria-busy="true">
		<Status tone="busy" reserve={status !== undefined && 'tall'}>{status ?? m.handoff_redirecting()}</Status>
	</div>
	{#if slow && retry}
		<p class="af-row start">
			<span>{m.handoff_slow()}</span>
			<Button variant="link" onclick={retry}>{m.handoff_retry()}</Button>
		</p>
	{/if}
</AuthStep>
