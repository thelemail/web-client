<script lang="ts">
	import { onMount } from 'svelte';
	import { keepPolicyFresh, policyMonitor } from './status.svelte';

	let asked = $state(false);

	onMount(keepPolicyFresh);

	$effect(() => {
		if (policyMonitor.resetRequired) asked = true;
	});
</script>

{#if asked}
	{#await import('./TrustResetDialog.svelte') then { default: TrustResetDialog }}
		<TrustResetDialog />
	{/await}
{/if}
