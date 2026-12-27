<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$core/utils.js';

	let {
		ref = $bindable(null),
		orientation = 'horizontal',
		joined = false,
		align = 'start',
		spacing = 'none',
		class: className,
		children,
		...rest
	}: WithElementRef<HTMLAttributes<HTMLDivElement>, HTMLDivElement> & {
		orientation?: 'horizontal' | 'vertical';
		joined?: boolean;
		align?: 'start' | 'end' | 'stretch';
		spacing?: 'none' | 'sm' | 'md' | 'lg';
	} = $props();
</script>

<div
	bind:this={ref}
	data-slot="button-group"
	data-orientation={orientation}
	data-align={align}
	data-spacing={spacing}
	role="group"
	class={cn('ui-actions', joined && 'btn-split', className)}
	{...rest}
>
	{@render children?.()}
</div>
