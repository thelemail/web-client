<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { onMount, type Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '../button';

	let { children, label, latest, ref = $bindable(), follow = true, class: className, ...rest }: PassThrough<{
		children: Snippet; label: string; latest: string; ref?: HTMLDivElement; follow?: boolean;
	}> = $props();
	let content: HTMLDivElement;
	let anchored = $state(true);
	function jump() {
		if (ref) ref.scrollTop = ref.scrollHeight;
	}
	onMount(() => {
		if (ref) {
			ref.tabIndex = 0;
			if (follow) jump();
			else anchored = ref.scrollHeight <= ref.clientHeight;
		}
		const resize = new ResizeObserver(() => {
			if (follow && anchored) jump();
		});
		resize.observe(content);
		return () => resize.disconnect();
	});
</script>

<div class={cn("ui-scroller", className)} {...rest}>
	<div bind:this={ref} role="region" aria-label={label}
		onscroll={({currentTarget: el}) => anchored = el.scrollHeight - el.scrollTop - el.clientHeight < 12}>
		<div role="log" bind:this={content}>{@render children()}</div>
	</div>
	{#if !anchored}
		<Button size="sm" onclick={jump}><Icon icon="chevron-down" />{latest}</Button>
	{/if}
</div>
