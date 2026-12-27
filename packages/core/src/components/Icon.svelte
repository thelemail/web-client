<script lang="ts">
	import { liaison, type IconName } from '$core/icons/liaison';
	import type { SVGAttributes } from 'svelte/elements';

	interface Props extends Omit<SVGAttributes<SVGSVGElement>, 'viewBox'> {
		icon: IconName;
		size?: number | string;
	}

	let { icon, size = 24, class: className, ...rest }: Props = $props();

	const labelled = $derived(rest['aria-label'] != null || rest['aria-labelledby'] != null);
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="currentColor"
	aria-hidden={labelled ? undefined : 'true'}
	role={labelled ? 'img' : undefined}
	class={['icon', `icon-${icon}`, className]}
	{...rest}
>
	{#each liaison[icon] as [d, width], i (i)}
		<path {d} fill={width ? 'none' : 'currentColor'} stroke="currentColor" stroke-width={width} stroke-linejoin="round" stroke-linecap="round" />
	{/each}
</svg>
