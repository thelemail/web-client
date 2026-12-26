<script lang="ts">
	import type { Snippet } from 'svelte';
	import StepPills from './form/StepPills.svelte';
	import type { GateStage } from './scene/gate';
	import { currentStage } from './stage.svelte';

	let {
		title,
		lede,
		steps,
		gate = 'open',
		width = 'narrow',
		prominent = false,
		compact = false,
		headerSwitch = false,
		alert = false,
		onsubmit,
		children
	}: {
		title: string;
		lede?: string | Snippet;
		steps?: { total: number; current: number };
		gate?: GateStage;
		width?: 'narrow' | 'wide' | 'plan';
		prominent?: boolean;
		compact?: boolean;
		headerSwitch?: boolean;
		alert?: boolean;
		onsubmit?: () => void;
		children?: Snippet;
	} = $props();

	const stage = currentStage();

	$effect.pre(() => {
		if (!stage) return;
		stage.gate = gate;
		stage.headerSwitch = headerSwitch;
	});
</script>

{#snippet content()}
	{#if steps}<StepPills {...steps} />{/if}
	<header class="auth-lead">
		<h1 tabindex="-1">{title}</h1>
		{#if typeof lede === 'string'}
			<p>{lede}</p>
		{:else if lede}
			<p>{@render lede()}</p>
		{/if}
	</header>
	{#if children}<div class="auth-form">{@render children()}</div>{/if}
{/snippet}

{#if onsubmit}
	<form
		class="auth-step"
		class:prominent
		class:compact
		data-width={width}
		novalidate
		onsubmit={(event) => {
			event.preventDefault();
			onsubmit();
		}}
	>
		{@render content()}
	</form>
{:else}
	<section class="auth-step" class:prominent class:compact data-width={width} role={alert ? 'alert' : undefined}>
		{@render content()}
	</section>
{/if}
