<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import type { BoundaryLine } from './types';

	interface Props {
		heading: string;
		headingIcon?: IconName;
		lines: BoundaryLine[];
		noIcon?: 'x' | 'eye-off';
	}

	let { heading, headingIcon, lines, noIcon = 'eye-off' }: Props = $props();

	const HeadIcon = $derived(headingIcon);
</script>

<div class="bnd">
	<div class="bnd-h">
		{#if HeadIcon}<Icon icon={HeadIcon} size={13} />{/if}
		{heading}
	</div>
	{#each lines as line (line.text)}
		<div class="bnd-l {line.tone}">
			{#if line.icon}
				<Icon icon={line.icon} size={14} />
			{:else if line.tone === 'yes'}
				<Icon icon="check" size={14} />
			{:else if line.tone === 'warn'}
				<Icon icon="warning" size={14} />
			{:else if noIcon === 'x'}
				<Icon icon="close" size={14} />
			{:else}
				<Icon icon="eye-off" size={14} />
			{/if}
			<div>
				{line.text}
				{#if line.mono}<div class="m">{line.mono}</div>{/if}
			</div>
		</div>
	{/each}
</div>
