<script lang="ts">
	import '$core/styles/patterns.css';
	import { PinInput } from 'bits-ui';
	import { cn } from '$core/utils.js';

	let {
		id,
		inputId = id,
		ref = $bindable(null),
		inputRef = $bindable(null),
		value = $bindable(''),
		maxlength = 6,
		class: className,
		...rest
	}: Omit<PinInput.RootProps, 'children' | 'maxlength'> & { maxlength?: number } = $props();
</script>

<PinInput.Root
	id={inputId === id ? undefined : id}
	{inputId}
	bind:ref
	bind:inputRef
	bind:value
	{maxlength}
	class={cn('ui-otp', className)}
	{...rest}
>
	{#snippet children({ cells })}
		{#each cells as cell, index (index)}
			<PinInput.Cell {cell} class="ui-otp-cell">{cell.char ?? ''}</PinInput.Cell>
		{/each}
	{/snippet}
</PinInput.Root>
