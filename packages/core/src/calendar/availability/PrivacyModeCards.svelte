<script lang="ts">
	import { OptionTiles } from '$core/components/ui/option-tiles';
	import { accountSettings, type CalendarPrivacyDefault } from '$core/stores/accountSettings.svelte';
	import { m } from '$paraglide/messages.js';
	import { cal } from '../state.svelte';

	const MODES: {
		value: CalendarPrivacyDefault;
		label: () => string;
		body: () => string;
		facts: () => string[];
	}[] = [
		{
			value: 'private',
			label: () => m.cal_privacy_private(),
			body: () => m.cal_privacy_private_body(),
			facts: () => [m.cal_privacy_private_fact_server(), m.cal_privacy_private_fact_reminders()]
		},
		{
			value: 'busy',
			label: () => m.cal_privacy_busy(),
			body: () => m.cal_privacy_busy_body(),
			facts: () => [m.cal_privacy_busy_fact_server(), m.cal_privacy_busy_fact_shared()]
		},
		{
			value: 'shared',
			label: () => m.cal_privacy_shared(),
			body: () => m.cal_privacy_shared_body(),
			facts: () => [m.cal_privacy_shared_fact_server(), m.cal_privacy_shared_fact_shared()]
		}
	];

	const ICONS = { private: 'secure', busy: 'eye', shared: 'people' } as const;

	const options = $derived(MODES.map((mode) => ({ value: mode.value, title: mode.label(), icon: ICONS[mode.value] })));

	const NOTE: Record<CalendarPrivacyDefault, () => string> = {
		private: () => m.cal_privacy_note_private(),
		busy: () => m.cal_privacy_note_busy(),
		shared: () => m.cal_privacy_note_shared()
	};

	async function choose(mode: CalendarPrivacyDefault) {
		try {
			await accountSettings.persistCalendar({ ...accountSettings.calendar, defaultPrivacy: mode });
			cal.notify(NOTE[mode]());
		} catch {
			cal.notify(m.cal_privacy_save_failed(), 'error');
		}
	}
</script>

<OptionTiles
	bind:value={() => accountSettings.calendar.defaultPrivacy, (mode) => void choose(mode)}
	{options}
	columns={3}
	aria-label={m.cal_caldlg_default_privacy()}
>
	{#snippet tile(option)}
		{@const mode = MODES.find((item) => item.value === option.value)}
		<span class="pc-d">{mode?.body()}</span>
		<span class="pc-f">
			{#each mode?.facts() ?? [] as fact, i (fact)}{#if i}<br />{/if}{fact}{/each}
		</span>
	{/snippet}
</OptionTiles>
