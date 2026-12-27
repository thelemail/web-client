<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLAttributes<HTMLElement> = $props();
</script>

<section data-slot="card" class={cn('ui-card', className)} {...rest}>{@render children?.()}</section>
