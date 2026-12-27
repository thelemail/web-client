<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import { locationLabel, type MailLocation } from '../location';

	interface Props {
		location: MailLocation;
	}

	let { location }: Props = $props();

	const icons: Record<string, IconName> = {
		inbox: 'inbox',
		archive: 'archive',
		sent: 'sent',
		snoozed: 'snoozed',
		spam: 'spam',
		trash: 'trash'
	};

	const glyph = $derived(location.custom ? 'folder' : (icons[location.route] ?? 'folder'));
	const described = $derived(locationLabel(location));
</script>

<span class="locchip" title={described}>
	<Icon icon={glyph} size={11} aria-hidden="true" />
	<span class="locchip-name" aria-hidden="true">{location.name}</span>
	<span class="sr-only">{described}</span>
</span>
