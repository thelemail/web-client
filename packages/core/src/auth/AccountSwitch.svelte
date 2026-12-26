<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$core/components/ui/button';
	import { authSwitch } from './auth-switch';

	const swap = $derived(authSwitch(page.url));
</script>

{#if swap}
	<p class="account-switch">
		<span>{swap.lead}</span>
		<Button variant="link" href={swap.href}>{swap.label}</Button>
	</p>
{/if}
