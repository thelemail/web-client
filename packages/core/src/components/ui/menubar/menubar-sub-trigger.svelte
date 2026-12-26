<script lang="ts">
	import { Menubar } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';
	import { cn, type WithoutChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: WithoutChild<Menubar.SubTriggerProps> = $props();
</script>

<Menubar.SubTrigger bind:ref class={cn('menu-item', className)} data-slot="menubar-sub-trigger" {...rest}>
	{@render children?.()}
	<Icon icon="chevron-right" class="menu-item-more" />
</Menubar.SubTrigger>
