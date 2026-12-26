<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';
	let {
		children,
		class: className,
		variant = 'line',
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		variant?: 'line' | 'note' | 'outline';
	} = $props();
</script>

<div class={cn('ui-marker', className)} data-variant={variant} {...rest}>{@render children?.()}</div>
