<script lang="ts" generics="T">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import type { Snippet } from 'svelte';
	import { Pagination } from '../pagination';

	let {
		items,
		slide,
		page = $bindable(1),
		label,
		previous,
		next,
		class: className,
		...rest
	}: PassThrough<{
		items: readonly T[];
		slide: Snippet<[T, number]>;
		page?: number;
		label: string;
		previous: string;
		next: string;
	}> = $props();
	let start = $state<number | undefined>();
	const current = $derived(Math.min(items.length, Math.max(1, page)));
	function move(delta: number) {
		page = Math.max(1, Math.min(items.length, current + delta));
	}
</script>

{#if current}
	<section
		{...rest}
		class={cn("ui-carousel", className)}
		aria-label={label}
		ontouchstart={(e) => (start = e.touches[0]?.clientX)}
		ontouchend={(e) => {
			const dx = (start ?? 0) - e.changedTouches[0].clientX;
			if (start !== undefined && Math.abs(dx) > 48)
				move(Math.sign(dx) * (e.currentTarget.matches(':dir(rtl)') ? -1 : 1));
			start = undefined;
		}}
	>
		<div aria-live="polite" aria-atomic="true">
			{#key current}<div class="ui-slide">{@render slide(items[current - 1], current - 1)}</div>{/key}
		</div>
		<Pagination
			{label}
			{previous}
			{next}
			pages={items.length}
			bind:page={() => current, (p) => (page = p)}
		/>
	</section>
{/if}
