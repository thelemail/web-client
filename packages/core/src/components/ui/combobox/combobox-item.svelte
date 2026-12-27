<script lang="ts">
	import { Combobox } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';
	import type { Snippet } from 'svelte';

	let {
		ref = $bindable(null),
		class: className,
		label,
		children: content,
		...rest
	}: WithoutChildrenOrChild<Combobox.ItemProps> & { children?: Snippet } = $props();
</script>

<Combobox.Item bind:ref {label} class={cn('menu-item menu-item-check', className)} data-slot="combobox-item" {...rest}>
	{#snippet children({ selected })}
		<span class="menu-item-indicator">
			{#if selected}<Icon icon="check" />{/if}
		</span>
		{#if content}{@render content()}{:else}{label}{/if}
	{/snippet}
</Combobox.Item>
