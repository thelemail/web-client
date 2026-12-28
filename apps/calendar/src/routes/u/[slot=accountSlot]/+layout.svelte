<script lang="ts">
	import { onMount } from 'svelte';
	import { keepLogSynced } from '$core/directory/tlog/background-sync';
	import { followAccountSlot } from '$core/stores/follow-slot.svelte';

	let { children, data } = $props();

	followAccountSlot(
		() => data.accountId,
		() => data.slot
	);

	onMount(keepLogSynced);
</script>

{@render children()}
