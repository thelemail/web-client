<script lang="ts">
	import '$core/settings/settings.css';
	import { auth } from '$core/stores/session.svelte';
	import AccountHeadRefused from '$core/auth/AccountHeadRefused.svelte';
	import ReauthDialog from '$core/auth/ReauthDialog.svelte';

	let { children, data } = $props();

	$effect(() => {
		if (auth.vaultUnlockedFor(data.accountId) && !auth.sessionLost(data.accountId)) return;
		window.location.assign(`/login?slot=${data.slot}`);
	});
</script>

{#if data.headRefused}
	<AccountHeadRefused />
{:else}
	{@render children()}
{/if}

<ReauthDialog />
