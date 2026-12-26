<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { Button } from '../button';
	import Icon from '$core/components/Icon.svelte';
	let {
		page = $bindable(1),
		pages,
		previous,
		next,
		label,
		class: className,
		...rest
	}: PassThrough<{
		page?: number;
		pages: number;
		previous: string;
		next: string;
		label: string;
	}> = $props();
</script>

<nav class={cn("ui-pagination", className)} aria-label={label} {...rest}>
	<Button variant="ghost" size="icon-sm" disabled={page <= 1} aria-label={previous} onclick={() => page--}>
		<Icon icon="chevron-left" />
	</Button>
	<output>{page} / {pages}</output>
	<Button variant="ghost" size="icon-sm" disabled={page >= pages} aria-label={next} onclick={() => page++}>
		<Icon icon="chevron-right" />
	</Button>
</nav>
