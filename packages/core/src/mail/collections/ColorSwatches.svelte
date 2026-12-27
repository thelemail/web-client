<script lang="ts">
	import { Swatches } from '$core/components/ui/swatches';
	import { m } from '$paraglide/messages.js';
	import { COLLECTION_COLOR_KEYS, COLLECTION_COLOR_NAMES, COLLECTION_COLORS } from './palette';

	interface Props {
		value: string | null;
		allowNone?: boolean;
		disabled?: boolean;
	}

	let { value = $bindable(), allowNone = false, disabled = false }: Props = $props();

	const NONE = 'none';

	const options = $derived([
		...(allowNone ? [{ value: NONE, label: m.mail_collection_no_color() }] : []),
		...COLLECTION_COLOR_KEYS.map((key) => ({
			value: key as string,
			label: COLLECTION_COLOR_NAMES[key](),
			color: COLLECTION_COLORS[key]
		}))
	]);
	const current = $derived(options.find((o) => o.value === value)?.value ?? options[0].value);
</script>

<Swatches
	bind:value={() => current, (next) => (value = next === NONE ? null : next)}
	{options}
	{disabled}
	label={m.mail_collection_color()}
/>
