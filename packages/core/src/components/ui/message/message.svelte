<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLAttributes<HTMLElement> = $props();
</script>

<article data-slot="message" class={cn('ui-message', className)} {...rest}>{@render children?.()}</article>
