<script lang="ts">
	import '$core/styles/patterns.css';
	import { Slider } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(0),
		class: className,
		label,
		...rest
	}: WithoutChildrenOrChild<Omit<Extract<Slider.RootProps, { type: 'single' }>, 'type'>> & {
		label: string;
	} = $props();
</script>

<Slider.Root type="single" bind:ref bind:value class={cn('ui-slider', className)} {...rest}>
	<div class="ui-slider-track"><Slider.Range /></div>
	<Slider.Thumb index={0} aria-label={label} />
</Slider.Root>
