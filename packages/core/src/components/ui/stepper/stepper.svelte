<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { Button } from '../button';
	import { Input } from '../input';
	import Icon from '$core/components/Icon.svelte';

	let {
		value = $bindable(1),
		min = 1,
		max = 99,
		label,
		less,
		more,
		disabled = false,
		class: className,
		...rest
	}: PassThrough<{
		value?: number;
		min?: number;
		max?: number;
		label: string;
		less: string;
		more: string;
		disabled?: boolean;
	}> = $props();
	const clamp = (n: number) => (Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : min);
</script>

<div class={cn("ui-stepper", className)} role="group" aria-label={label} {...rest}>
	<Button
		variant="ghost"
		size="icon-sm"
		aria-label={less}
		disabled={disabled || value <= min}
		onclick={() => (value = clamp(value - 1))}
	>
		<Icon icon="remove" />
	</Button>
	<Input
		type="number"
		{min}
		{max}
		{disabled}
		{value}
		aria-label={label}
		onchange={(e) => {
			value = clamp(e.currentTarget.valueAsNumber);
			e.currentTarget.value = String(value);
		}}
	/>
	<Button
		variant="ghost"
		size="icon-sm"
		aria-label={more}
		disabled={disabled || value >= max}
		onclick={() => (value = clamp(value + 1))}
	>
		<Icon icon="add" />
	</Button>
</div>
