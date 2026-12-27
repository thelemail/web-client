<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import type { IconName } from '$core/icons/liaison';

	let { icon = 'info', tone = 'info', children }: { icon?: IconName; tone?: 'info' | 'ok' | 'bad'; children: Snippet } = $props();
</script>

<p class="af-note" data-tone={tone} role={tone === 'bad' ? 'alert' : undefined}>
	<Icon icon={tone === 'ok' ? 'check' : tone === 'bad' ? 'error' : icon} size={16} /><span>{@render children()}</span>
</p>
