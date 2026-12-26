<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import Heading from './Heading.svelte';

	interface Props {
		icon: IconName;
		title: string;
		desc: string;
		status?: string;
		statusKind?: 'ok' | 'neutral';
		cta: string;
		tone?: 'danger';
		onLaunch: () => void;
	}

	let {
		icon,
		title,
		desc,
		status,
		statusKind = 'neutral',
		cta,
		tone,
		onLaunch
	}: Props = $props();
</script>

<div class={'ceremony-row' + (tone ? ' tone-' + tone : '')}>
	<span class="cr-ic"><Icon {icon} size={20} /></span>
	<div class="cr-body">
		<div class="cr-title">
			<Heading>{title}</Heading>
			{#if status}<span class={'cr-status s-' + statusKind}>{status}</span>{/if}
		</div>
		<div class="cr-desc">{desc}</div>
	</div>
	<Button variant={tone === 'danger' ? 'danger' : 'neutral'} size="sm" onclick={onLaunch}>
		{cta}<Icon icon="right" size={14} />
	</Button>
</div>
