<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLAttributes<HTMLElement> = $props();
</script>

<aside data-slot="sidebar" class={cn('ui-sidebar', className)} {...rest}>{@render children?.()}</aside>
