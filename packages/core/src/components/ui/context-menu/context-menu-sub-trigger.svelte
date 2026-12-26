<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: WithoutChild<ContextMenu.SubTriggerProps> = $props();
</script>

<ContextMenu.SubTrigger bind:ref class={cn('menu-item', className)} data-slot="context-menu-sub-trigger" {...rest}>
	{@render children?.()}
	<Icon icon="chevron-right" class="menu-item-more" />
</ContextMenu.SubTrigger>
