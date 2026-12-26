<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLAttributes<HTMLElement> = $props();
</script>

<kbd data-slot="kbd" class={cn('ui-kbd', className)} {...rest}>{@render children?.()}</kbd>
