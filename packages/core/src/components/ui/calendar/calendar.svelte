<script lang="ts">
	import '$core/styles/primitives.css';
	import { Calendar as Primitive } from 'bits-ui';
	import Grid from './calendar-grid.svelte';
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
	}: WithoutChildrenOrChild<Omit<Extract<Primitive.RootProps, { type: 'single' }>, 'type'>> = $props();
</script>

<Primitive.Root
	type="single"
	bind:ref
	bind:value
	bind:placeholder
	{weekStartsOn}
	locale={locale ?? i18n.tag}
	data-slot="calendar"
	class={cn('ui-calendar', className)}
	{...rest}
>
	{#snippet children({ months, weekdays })}
		<Grid {months} {weekdays} />
	{/snippet}
</Primitive.Root>
