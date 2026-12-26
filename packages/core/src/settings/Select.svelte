<script lang="ts">
	import { NativeSelect } from '$core/components/ui/native-select';
	import Icon from '$core/components/Icon.svelte';
	import { faChevronDown } from '@fortawesome/pro-regular-svg-icons';
	import { getRowNames } from './a11y';

	interface Props {
		value: string;
		options: (string | { v: string; l: string; lang?: string })[];
		onChange: (value: string) => void;
		narrow?: boolean;
		ariaLabel?: string;
		disabled?: boolean;
		id?: string;
	}

	let { value, options, onChange, narrow = false, ariaLabel, disabled = false, id }: Props = $props();

	const row = getRowNames();
</script>

<span class="sel">
	<NativeSelect
		class={narrow ? 'narrow' : undefined}
		density="sm"
		{id}
		{value}
		aria-label={ariaLabel}
		aria-labelledby={ariaLabel || id ? undefined : row?.labelId}
		aria-describedby={row?.descId}
		{disabled}
		onchange={(e) => onChange((e.currentTarget as HTMLSelectElement).value)}
	>
		{#each options as o (typeof o === 'string' ? o : o.v)}
			{#if typeof o === 'string'}
				<option value={o}>{o}</option>
			{:else}
				<option value={o.v} lang={o.lang}>{o.l}</option>
			{/if}
		{/each}
	</NativeSelect>
	<span class="chev"><Icon icon={faChevronDown} size={15} /></span>
</span>
