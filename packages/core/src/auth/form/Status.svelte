<script lang="ts">
	import { Spinner } from '$core/components/ui/spinner';
	import type { Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';

	let {
		id,
		tone = 'hint',
		reserve = false,
		children
	}: {
		id?: string;
		tone?: 'hint' | 'ok' | 'bad' | 'busy';
		reserve?: boolean | 'tall';
		children?: Snippet;
	} = $props();
</script>

<p class="af-status" class:reserve={!!reserve} class:tall={reserve === 'tall'} {id} data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
	{#if children}
		{#if tone === 'bad'}<Icon icon="warning" size={14} />{:else if tone === 'ok'}<Icon icon="check" size={14} />{:else if tone === 'busy'}<Spinner size={15} />{/if}<span>{@render children()}</span>
	{/if}
</p>
