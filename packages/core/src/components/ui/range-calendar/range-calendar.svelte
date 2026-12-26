<script lang="ts">
	import '$core/styles/primitives.css';
	import { RangeCalendar as Primitive } from 'bits-ui';
	import Grid from '../calendar/calendar-grid.svelte';
	import { i18n } from '$core/i18n/locale.svelte';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		placeholder = $bindable(),
		class: className,
		weekStartsOn = 1,
		locale,
		...rest
	}: WithoutChildrenOrChild<Primitive.RootProps> = $props();
</script>

<Primitive.Root
	bind:ref
	bind:value
	bind:placeholder
	{weekStartsOn}
	locale={locale ?? i18n.tag}
	data-slot="range-calendar"
	class={cn('ui-calendar', className)}
	{...rest}
>
	{#snippet children({ months, weekdays })}
		<Grid {months} {weekdays} range />
	{/snippet}
</Primitive.Root>
