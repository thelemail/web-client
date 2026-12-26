<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';
	import type { Snippet } from 'svelte';

	let {
		ref = $bindable(null),
		checked = $bindable(false),
		indeterminate = $bindable(false),
		class: className,
		children: content,
		...rest
	}: WithoutChildrenOrChild<ContextMenu.CheckboxItemProps> & { children?: Snippet } = $props();
</script>

<ContextMenu.CheckboxItem
	bind:ref
	bind:checked
	bind:indeterminate
	class={cn('menu-item menu-item-check', className)}
	data-slot="context-menu-checkbox-item"
	{...rest}
>
	{#snippet children({ checked, indeterminate })}
		<span class="menu-item-indicator">
			{#if indeterminate}<Icon icon="remove" />{:else if checked}<Icon icon="check" />{/if}
		</span>
		{@render content?.()}
	{/snippet}
</ContextMenu.CheckboxItem>
