<script lang="ts">
	import { Menubar } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';
	import type { Snippet } from 'svelte';

	let {
		ref = $bindable(null),
		class: className,
		children: content,
		...rest
	}: WithoutChildrenOrChild<Menubar.RadioItemProps> & { children?: Snippet } = $props();
</script>

<Menubar.RadioItem
	bind:ref
	class={cn('menu-item menu-item-check', className)}
	data-slot="menubar-radio-item"
	{...rest}
>
	{#snippet children({ checked })}
		<span class="menu-item-indicator">
			{#if checked}<Icon icon="check" />{/if}
		</span>
		{@render content?.()}
	{/snippet}
</Menubar.RadioItem>
