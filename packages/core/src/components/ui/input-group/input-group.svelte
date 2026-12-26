<script lang="ts">
	import '$core/styles/patterns.css';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLAttributes<HTMLElement> = $props();
</script>

<div data-slot="input-group" class={cn('ui-input-group', className)} {...rest}>{@render children?.()}</div>
