<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { productHost, productTarget } from '$core/products';
	import { addressHint } from '$core/producthandoff/pending';
	import { recoverStartUrl } from '$core/producthandoff/recover';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import { m } from '$paraglide/messages.js';

	function go() {
		if (productTarget('auth')) window.location.assign(recoverStartUrl(addressHint(page.url.searchParams.get('email'))));
		else void goto('/login', { replace: true });
	}

	onMount(go);
</script>

<HandoffCard
	title={m.handoff_to_auth_recover_title()}
	lede={m.handoff_to_auth_recover_lede({ host: productHost('auth') })}
	to={productHost('auth')}
	retry={go}
/>
