<script lang="ts">
	import { Button } from '$core/components/ui/button';
	import { m } from '$paraglide/messages.js';

	let {
		id,
		address,
		disabled = false,
		onchange
	}: { id?: string; address: string; disabled?: boolean; onchange?: () => void } = $props();
</script>

<div class="auth-address">
	<input class="af-hidden-user" {id} type="email" value={address} autocomplete="username" readonly tabindex="-1" aria-hidden="true" />
	<span class="mono">{address}</span>
	{#if onchange}<Button variant="link" {disabled} onclick={onchange}>{m.auth_login_change_email()}</Button>{/if}
</div>
