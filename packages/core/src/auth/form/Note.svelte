<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon, { type IconSource } from '$core/components/Icon.svelte';

	let { icon = 'info', tone = 'info', children }: { icon?: IconSource; tone?: 'info' | 'ok' | 'bad'; children: Snippet } = $props();
</script>

<p class="af-note" data-tone={tone} role={tone === 'bad' ? 'alert' : undefined}>
	<Icon icon={tone === 'ok' ? 'check' : tone === 'bad' ? 'warning' : icon} size={16} /><span>{@render children()}</span>
</p>
