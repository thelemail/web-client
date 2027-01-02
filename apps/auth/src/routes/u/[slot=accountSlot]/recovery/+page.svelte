<script lang="ts">
	import { hasPendingAuthorize } from '$core/producthandoff/pending';
	import RecoveryStart from '$core/recovery/RecoveryStart.svelte';
	import { m } from '$paraglide/messages.js';

	let { data } = $props();

	const toMailbox = $derived(hasPendingAuthorize() || data.reason === 'reset');
</script>

<svelte:head>
	<title>{m.recovery_start_page_title()}</title>
</svelte:head>

{#key data.accountId}
	<RecoveryStart accountId={data.accountId} reason={data.reason} returnTo={toMailbox ? `/u/${data.slot}/mail` : `/u/${data.slot}`} />
{/key}
