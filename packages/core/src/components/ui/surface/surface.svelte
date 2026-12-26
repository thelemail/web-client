<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$core/utils.js';

	let {
		ref = $bindable(null),
		variant = 'default',
		class: className,
		children,
		...rest
	}: WithElementRef<HTMLAttributes<HTMLDivElement>, HTMLDivElement> & {
		variant?: 'default' | 'muted' | 'floating' | 'tray';
	} = $props();
</script>

<div bind:this={ref} data-slot="surface" data-variant={variant} class={cn('ui-surface', className)} {...rest}>
	{@render children?.()}
</div>
