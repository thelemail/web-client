<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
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
	}: PassThrough<{
		value?: string;
		options: { value: string; label: string; color: string; ink: string }[];
		label: string;
		disabled?: boolean;
	}> = $props();
</script>

<RadioGroup.Root orientation="horizontal" bind:value {disabled} aria-label={label} class={cn("ui-swatches", className)} {...rest}>
	{#each options as option (option.value)}
		<RadioGroup.Item
			value={option.value}
			class="ui-swatch"
			aria-label={option.label}
			title={option.label}
			style={{ '--swatch-bg': option.color, '--swatch-ink': option.ink }}
		>
			{#if value === option.value}<Icon icon="check" size={18} />{/if}
		</RadioGroup.Item>
	{/each}
</RadioGroup.Root>
