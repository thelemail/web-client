<script lang="ts">
	import '$core/styles/primitives.css';
	import { Calendar, RangeCalendar } from 'bits-ui';
	type CalendarRootSnippetProps = Parameters<NonNullable<Calendar.RootProps['children']>>[0];
	import Icon from '$core/components/Icon.svelte';
	import { m } from '$paraglide/messages.js';
	import { Button } from '../button';

	let { months, weekdays, range = false }: CalendarRootSnippetProps & { range?: boolean } = $props();
	const Cell = $derived(range ? RangeCalendar.Cell : Calendar.Cell);
	const Day = $derived(range ? RangeCalendar.Day : Calendar.Day);
</script>

<Calendar.Header class="ui-calendar-head">
	<Calendar.Heading />
	<Calendar.PrevButton>
		{#snippet child({ props })}
			<Button {...props} variant="ghost" size="icon-sm" aria-label={m.cal_mini_prev_month()}>
				<Icon icon="chevron-left" />
			</Button>
		{/snippet}
	</Calendar.PrevButton>
	<Calendar.NextButton>
		{#snippet child({ props })}
			<Button {...props} variant="ghost" size="icon-sm" aria-label={m.cal_mini_next_month()}>
				<Icon icon="chevron-right" />
			</Button>
		{/snippet}
	</Calendar.NextButton>
</Calendar.Header>
{#each months as month (month.value.toString())}
	<Calendar.Grid class="ui-calendar-grid">
		<Calendar.GridHead>
			<Calendar.GridRow>
				{#each weekdays as day, index (index)}
					<Calendar.HeadCell>{day}</Calendar.HeadCell>
				{/each}
			</Calendar.GridRow>
		</Calendar.GridHead>
		<Calendar.GridBody>
			{#each month.weeks as week (week[0].toString())}
				<Calendar.GridRow>
					{#each week as date (date.toString())}
						<Cell {date} month={month.value}>
							<Day class="ui-day" />
						</Cell>
					{/each}
				</Calendar.GridRow>
			{/each}
		</Calendar.GridBody>
	</Calendar.Grid>
{/each}
