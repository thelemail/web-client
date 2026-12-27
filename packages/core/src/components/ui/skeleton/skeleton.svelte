<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let {
		width,
		height,
		shape = 'line',
		class: className,
		...rest
	}: Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & {
		width?: number | string;
		height?: number | string;
		shape?: 'line' | 'avatar' | 'control' | 'title';
	} = $props();

	function length(value?: number | string) {
		return typeof value === 'number' ? value + 'px' : value;
	}
</script>

<span
	aria-hidden="true"
	data-slot="skeleton"
	data-shape={shape}
	class={cn('skeleton', className)}
	style:--skeleton-width={length(width)}
	style:--skeleton-height={length(height)}
	{...rest}
></span>
