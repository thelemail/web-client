<script lang="ts">
	import '$core/styles/primitives.css';
	import { parseDate, type DateValue } from '@internationalized/date';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import Icon from '$core/components/Icon.svelte';
	import { m } from '$paraglide/messages.js';
	import { Calendar } from '../calendar';
	import { Input } from '../input';
	import { Button } from '../button';
	import * as Popover from '../popover';

	type Props = Omit<HTMLInputAttributes, 'type' | 'value' | 'files' | 'min' | 'max'> & {
		value?: string;
		open?: boolean;
		min?: string;
		max?: string;
		locale?: string;
		triggerLabel?: string;
		onValueChange?: (date: string) => void;
	};

	let {
		value = $bindable(''),
		open = $bindable(false),
		min,
		max,
		disabled,
		readonly,
		locale,
		triggerLabel = m.cal_editor_pick_date(),
		onValueChange,
		onchange,
		...rest
	}: Props = $props();
	let field = $state<HTMLInputElement | null>(null);

	function date(text?: string) {
		if (!text) return undefined;
		try {
			return parseDate(text);
		} catch {
			return undefined;
		}
	}

	function pick(day?: DateValue) {
		if (!day || !field || disabled || readonly) return;
		field.value = day.toString();
		field.dispatchEvent(new Event('input', { bubbles: true }));
		field.dispatchEvent(new Event('change', { bubbles: true }));
		open = false;
	}
</script>

<div class="ui-date-picker" data-slot="date-picker">
	<Input
		{...rest}
		type="date"
		bind:ref={field}
		bind:value
		{min}
		{max}
		{disabled}
		{readonly}
		onchange={(event) => {
			onValueChange?.(event.currentTarget.value);
			onchange?.(event);
		}}
	/>
	<Popover.Root bind:open>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					class="ui-date-trigger"
					variant="ghost"
					size="icon-sm"
					aria-label={triggerLabel}
					disabled={disabled || readonly}
				>
					<Icon icon="scheduled" />
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content align="start" collisionPadding={12} class="ui-date-popover">
			<Calendar
				value={date(value)}
				minValue={date(min)}
				maxValue={date(max)}
				{locale}
				onValueChange={pick}
				preventDeselect
				initialFocus
				calendarLabel={triggerLabel}
			/>
		</Popover.Content>
	</Popover.Root>
</div>
