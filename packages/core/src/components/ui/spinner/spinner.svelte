<script lang="ts">
	import { prefersReducedMotion } from 'svelte/motion';
	import { duration, inks, petals, shapes } from './rosette';
	import { cn, type PassThrough } from '$core/utils.js';

	let { size = 16, delay = 0, label, class: className, ...rest }: PassThrough<{ size?: number; delay?: number; label?: string; class?: string }, SVGSVGElement> = $props();
</script>

<svg
	data-slot="spinner"
	class:delayed={delay > 0}
	style:--spinner-delay={delay > 0 ? delay + "ms" : undefined}
	class={cn("rosette", className)}
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="currentColor"
	role={label ? "status" : undefined}
	aria-label={label}
	aria-hidden={label ? undefined : "true"}
	focusable="false"
	{...rest}
>
	{#each petals as petal (petal.turn)}
		<path transform={petal.turn} d={petal.shape} opacity={petal.ink}>
			{#if !prefersReducedMotion.current}
				<animate attributeName="d" dur={duration} begin={petal.begin} values={shapes} repeatCount="indefinite" />
				<animate attributeName="opacity" dur={duration} begin={petal.begin} values={inks} repeatCount="indefinite" />
			{/if}
		</path>
	{/each}
	<circle cx="12" cy="12" r="1.32" />
</svg>
