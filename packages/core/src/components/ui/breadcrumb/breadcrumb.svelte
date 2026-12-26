<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import Icon from '$core/components/Icon.svelte';
	let { label, items, class: className, ...rest }: PassThrough<{ label: string; items: { text: string; href?: string; onclick?: () => void }[] }> = $props();
</script>

<nav class={cn("ui-breadcrumb", className)} aria-label={label} {...rest}>
	{#each items as item, index (index)}
		{#if index}<Icon icon="chevron-right" size={14} />{/if}
		{#if index === items.length - 1}<span aria-current="page">{item.text}</span>
		{:else if item.href}<a href={item.href}>{item.text}</a>
		{:else}<button type="button" onclick={item.onclick}>{item.text}</button>{/if}
	{/each}
</nav>
