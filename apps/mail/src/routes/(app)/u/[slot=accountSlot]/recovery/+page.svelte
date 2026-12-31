<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import { resolveReturnTo } from '$core/auth/return-to';
	import { unlockAtAuth } from '$core/custody/unlock';
	import { productHost } from '$core/products';
	import { m } from '$paraglide/messages.js';

	let { data } = $props();

	function go() {
		const returnTo = resolveReturnTo(page.url.searchParams.get('redirect'), data.slot);
		unlockAtAuth(data.accountId, returnTo).catch((err) => console.warn('recovery: could not open the account origin', err));
	}

	onMount(go);
</script>

<svelte:head>
	<title>{m.recovery_start_page_title()}</title>
</svelte:head>

<AuthShell strip={false}>
	<HandoffCard
		title={m.recovery_start_title()}
		lede={m.recovery_start_handoff_lede({ host: productHost('auth') })}
		to={productHost('auth')}
		retry={go}
	/>
</AuthShell>
