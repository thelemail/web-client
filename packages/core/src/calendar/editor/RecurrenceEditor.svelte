<script lang="ts">
	import { NativeSelect } from '$core/components/ui/native-select';
	import { Input } from '$core/components/ui/input';
	import { Button } from '$core/components/ui/button';
	import ICAL from 'ical.js';
	import { Chip } from '$core/components/ui/chip';
	import { Segmented } from '$core/components/ui/segmented';
	import { m } from '$paraglide/messages.js';
	import { weekdayName } from '$core/i18n/intl';

	interface Props {
		value: string | undefined;
		startDate: string;
		onChange: (rrule: string | undefined) => void;
	}

	let { value, startDate, onChange }: Props = $props();

	type Freq = 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
	const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
	const DAY_INDEX: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

	let freq = $state<Freq>('NONE');
	let interval = $state(1);
	let byday = $state<string[]>([]);
	let ends = $state<'never' | 'on' | 'after'>('never');
	let until = $state('');
	let count = $state(10);
	let custom = $state(false);
	let seeded = false;

	function dayOf(date: string): string {
		const d = new Date(`${date}T00:00:00Z`);
		return DAYS[(d.getUTCDay() + 6) % 7];
	}

	$effect(() => {
		if (seeded) return;
		seeded = true;
		if (!value) return;
		try {
			const r = ICAL.Recur.fromString(value);
			freq = r.freq as Freq;
			interval = r.interval || 1;
			byday = ((r.parts.BYDAY as string[] | undefined) ?? []).map((d) => d.replace(/^[-+]?\d+/, ''));
			if (r.count) {
				ends = 'after';
				count = r.count;
			} else if (r.until) {
				ends = 'on';
				until = r.until.toString().slice(0, 10);
			}
			custom = interval > 1 || ends !== 'never' || (freq === 'WEEKLY' && byday.length > 1);
		} catch {
			freq = 'NONE';
		}
	});

	function emit() {
		if (freq === 'NONE') {
			onChange(undefined);
			return;
		}
		const parts: string[] = [`FREQ=${freq}`];
		if (interval > 1) parts.push(`INTERVAL=${interval}`);
		if (freq === 'WEEKLY') {
			const days = byday.length ? byday : [dayOf(startDate)];
			parts.push(`BYDAY=${days.join(',')}`);
		}
		if (ends === 'after' && count > 0) parts.push(`COUNT=${count}`);
		if (ends === 'on' && until) parts.push(`UNTIL=${until.replace(/-/g, '')}T235959`);
		onChange(parts.join(';'));
	}

	function pick(next: Freq) {
		freq = next;
		if (next === 'WEEKLY' && !byday.length) byday = [dayOf(startDate)];
		emit();
	}

	function toggleDay(d: string) {
		byday = byday.includes(d) ? byday.filter((x) => x !== d) : [...byday, d];
		if (!byday.length) byday = [dayOf(startDate)];
		emit();
	}
</script>

<div class="rec">
	<Segmented
		value={freq}
		options={[
			{ value: 'NONE', label: m.cal_rec_once() },
			{ value: 'DAILY', label: m.cal_rec_daily() },
			{ value: 'WEEKLY', label: m.cal_rec_weekly() },
			{ value: 'MONTHLY', label: m.cal_rec_monthly() },
			{ value: 'YEARLY', label: m.cal_rec_yearly() }
		]}
		onValueChange={pick}
		block
	/>
	{#if freq !== 'NONE'}
		<Button variant="link" class="rec-more" onclick={() => (custom = !custom)}>
			{custom ? m.cal_rec_fewer() : m.cal_rec_more()}
		</Button>
		{#if freq === 'WEEKLY'}
			<div class="rec-days">
				{#each DAYS as d (d)}
					<Chip
						size="sm"
						bind:pressed={() => byday.includes(d), () => toggleDay(d)}
						aria-label={weekdayName(DAY_INDEX[d], 'long')}
					>
						{weekdayName(DAY_INDEX[d], 'narrow')}
					</Chip>
				{/each}
			</div>
		{/if}
		{#if custom}
			<div class="rec-row">
				<label>
					{m.cal_rec_every()}
					<Input density="sm" type="number" min="1" max="99" bind:value={interval} onchange={emit} />
					{freq === 'DAILY'
						? m.cal_rec_unit_days()
						: freq === 'WEEKLY'
							? m.cal_rec_unit_weeks()
							: freq === 'MONTHLY'
								? m.cal_rec_unit_months()
								: m.cal_rec_unit_years()}
				</label>
			</div>
			<div class="rec-row">
				<label>
					{m.cal_rec_ends()}
					<NativeSelect density="sm" bind:value={ends} onchange={emit}>
						<option value="never">{m.cal_rec_ends_never()}</option>
						<option value="on">{m.cal_rec_ends_on()}</option>
						<option value="after">{m.cal_rec_ends_after()}</option>
					</NativeSelect>
				</label>
				{#if ends === 'on'}
					<Input density="sm" type="date" bind:value={until} onchange={emit} />
				{:else if ends === 'after'}
					<label><Input density="sm" type="number" min="1" max="999" bind:value={count} onchange={emit} /> {m.cal_rec_times()}</label>
				{/if}
			</div>
		{/if}
	{/if}
</div>
