<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import type { Snippet } from 'svelte';
	import Heading from './Heading.svelte';

	interface Props {
		icon?: IconName;
		tone?: 'success' | 'warning';
		title: string;
		desc: string;
		children?: Snippet;
	}

	let { icon = 'check', tone = 'success', title, desc, children }: Props = $props();
</script>

<div class="cer-done">
	<span class="cd-badge" class:warn={tone === 'warning'}><Icon {icon} size={30} /></span>
	<Heading class="cd-title">{title}</Heading>
	<p class="cd-desc">{desc}</p>
	{#if children}{@render children()}{/if}
</div>
