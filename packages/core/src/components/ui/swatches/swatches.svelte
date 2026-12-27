<script lang="ts">
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { RadioGroup } from 'bits-ui';
	import Icon from '$core/components/Icon.svelte';

	let {
		value = $bindable(''),
		options,
		label,
		disabled,
		class: className,
		...rest
	}: WithoutChildrenOrChild<Omit<RadioGroup.RootProps, 'value' | 'orientation'>> & {
		value?: string;
		options: { value: string; label: string; color?: string; ink?: string }[];
		label: string;
	} = $props();
</script>

<RadioGroup.Root orientation="horizontal" bind:value {disabled} aria-label={label} class={cn("ui-swatches", className)} {...rest}>
	{#each options as option (option.value)}
		<RadioGroup.Item
			value={option.value}
			class="ui-swatch"
			aria-label={option.label}
			title={option.label}
			data-empty={option.color ? undefined : ''}
			style={{ '--swatch-bg': option.color ?? 'var(--surface)', '--swatch-ink': option.ink ?? 'var(--surface)' }}
		>
			{#if value === option.value}<Icon icon="check" size={18} />{/if}
		</RadioGroup.Item>
	{/each}
</RadioGroup.Root>
