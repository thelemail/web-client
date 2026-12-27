<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';
	import type { Snippet } from 'svelte';

	let {
		ref = $bindable(null),
		class: className,
		children: content,
		...rest
	}: WithoutChildrenOrChild<ContextMenu.RadioItemProps> & { children?: Snippet } = $props();
</script>

<ContextMenu.RadioItem
	bind:ref
	class={cn('menu-item menu-item-check', className)}
	data-slot="context-menu-radio-item"
	{...rest}
>
	{#snippet children({ checked })}
		<span class="menu-item-indicator">
			{#if checked}<Icon icon="check" />{/if}
		</span>
		{@render content?.()}
	{/snippet}
</ContextMenu.RadioItem>
