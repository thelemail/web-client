<script lang="ts">
	import { Menubar } from 'bits-ui';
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
	}: WithoutChildrenOrChild<Menubar.CheckboxItemProps> & { children?: Snippet } = $props();
</script>

<Menubar.CheckboxItem
	bind:ref
	bind:checked
	bind:indeterminate
	class={cn('menu-item menu-item-check', className)}
	data-slot="menubar-checkbox-item"
	{...rest}
>
	{#snippet children({ checked, indeterminate })}
		<span class="menu-item-indicator">
			{#if indeterminate}<Icon icon="remove" />{:else if checked}<Icon icon="check" />{/if}
		</span>
		{@render content?.()}
	{/snippet}
</Menubar.CheckboxItem>
