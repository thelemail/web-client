<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import RecoverFlow from '$core/auth/RecoverFlow.svelte';
	import { requestPersistence } from '$core/auth/storage-persistence';
	import { addressHint, hasPendingAuthorize, takeRecoverTried } from '$core/producthandoff/pending';
	import { recoverStartUrl } from '$core/producthandoff/recover';
	import { productTarget } from '$core/products';
	import { recoveryPath } from '$core/recovery/gate';
	import { auth } from '$core/stores/session.svelte';

	let ready = $state(false);

	onMount(() => {
		if (hasPendingAuthorize() || !productTarget('app') || takeRecoverTried()) ready = true;
		else window.location.replace(recoverStartUrl(addressHint(page.url.searchParams.get('email'))));
	});

	async function afterReset(slot: number) {
		await requestPersistence();
		await goto(auth.recoveryEnabled === false ? recoveryPath(slot) : `/u/${slot}/mail`);
	}
</script>

{#if ready}
	<RecoverFlow {afterReset} />
{/if}
