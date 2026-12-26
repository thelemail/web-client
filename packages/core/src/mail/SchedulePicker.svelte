<script lang="ts">
	import { Input } from '$core/components/ui/input';
	import { OptionTiles } from '$core/components/ui/option-tiles';
	import { m } from '$paraglide/messages.js';
	import { faClock } from '@fortawesome/pro-regular-svg-icons';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { formatWhenLong } from './data';
	import {
		parseLocalInput,
		scheduleBounds,
		schedulePresets,
		toLocalInput,
		validateWhen,
		type TimeRangeError
	} from './timePresets';

	interface Props {
		busy?: boolean;
		onSchedule: (when: Date) => void;
		onClose: () => void;
	}

	let { busy = false, onSchedule, onClose }: Props = $props();

	const now = new Date();
	const bounds = scheduleBounds(now);
	const presets = schedulePresets(now);

	const CUSTOM = 'custom';
	const options = [
		...presets.map((p) => ({ value: p.id as string, title: p.label, description: formatWhenLong(p.when, now) })),
		{ value: CUSTOM, title: m.mail_pick_date_time() }
	];
	let selected = $state<string>(presets[0]?.id ?? CUSTOM);
	let customValue = $state(toLocalInput(presets[0]?.when ?? bounds.min));

	const customWhen = $derived(parseLocalInput(customValue));
	const when = $derived(
		selected === CUSTOM ? customWhen : (presets.find((p) => p.id === selected)?.when ?? null)
	);
	const rangeError = $derived(validateWhen(when, bounds));

	const RANGE_MESSAGES: Record<TimeRangeError, () => string> = {
		invalid: () => m.mail_time_invalid(),
		past: () => m.mail_time_past(),
		too_soon: () => m.mail_schedule_too_soon(),
		too_far: () => m.mail_schedule_too_far()
	};

	function confirm() {
		if (!when || rangeError) return;
		onSchedule(when);
	}
</script>

{#snippet body()}
	<p class="dialog-p">{m.mail_schedule_body()}</p>
	<OptionTiles
		class="option-tiles-single sch-list"
		bind:value={selected}
		{options}
		disabled={busy}
		aria-label={m.mail_schedule_body()}
	/>
	{#if selected === CUSTOM}
		<Input
			class="sch-input"
			type="datetime-local"
			bind:value={customValue}
			min={toLocalInput(bounds.min)}
			max={toLocalInput(bounds.max)}
			disabled={busy}
			aria-label={m.mail_schedule_input_aria()}
		/>
	{/if}
	{#if rangeError}
		<p class="dialog-hint">{RANGE_MESSAGES[rangeError]()}</p>
	{:else if when}
		<p class="dialog-hint">{m.mail_schedule_goes_out({ when: formatWhenLong(when, now).toLowerCase() })}</p>
	{/if}
{/snippet}

<ConfirmDialog
	icon={faClock}
	title={m.mail_schedule_title()}
	confirmLabel={m.mail_schedule_confirm()}
	{busy}
	disabled={!when || !!rangeError}
	{body}
	onConfirm={confirm}
	{onClose}
/>
