<script lang="ts" module>
	import type { IconDefinition } from '@fortawesome/fontawesome-common-types';
	import type { IconName } from '$core/icons/liaison';

	export type IconSource = IconDefinition | IconName;
</script>

<script lang="ts">
	import { liaison } from '$core/icons/liaison';
	import type { SVGAttributes } from 'svelte/elements';

	interface Props extends Omit<SVGAttributes<SVGSVGElement>, 'viewBox'> {
		icon: IconSource;
		size?: number | string;
	}

	const OPTICAL = 0.875;

	let { icon, size = 24, class: className, ...rest }: Props = $props();

	const viewBox = $derived.by(() => {
		if (typeof icon === 'string') return '0 0 24 24';
		const [w, h] = icon.icon;
		const side = Math.max(w, h) / OPTICAL;
		return `${(w - side) / 2} ${(h - side) / 2} ${side} ${side}`;
	});
	const paths = $derived.by(() => {
		if (typeof icon === 'string') return [];
		const d = icon.icon[4];
		return Array.isArray(d) ? d : [d];
	});
	const labelled = $derived(rest['aria-label'] != null || rest['aria-labelledby'] != null);
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	width={size}
	height={size}
	{viewBox}
	fill="currentColor"
	aria-hidden={labelled ? undefined : 'true'}
	role={labelled ? 'img' : undefined}
	class={['icon', `icon-${typeof icon === 'string' ? icon : icon.iconName}`, className]}
	{...rest}
>
	{#if typeof icon === 'string'}
		{#each liaison[icon] as [d, width], i (i)}
			<path {d} fill={width ? 'none' : 'currentColor'} stroke="currentColor" stroke-width={width} stroke-linejoin="round" stroke-linecap="round" />
		{/each}
	{:else}
		{#each paths as d, i (i)}<path {d} />{/each}
	{/if}
</svg>
