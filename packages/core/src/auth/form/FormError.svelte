<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { unfold } from './unfold';

	let { id, children }: { id?: string; children: Snippet } = $props();
</script>

<p class="af-error" {id} role="alert" transition:unfold><Icon icon="warning" size={15} /><span>{@render children()}</span></p>
