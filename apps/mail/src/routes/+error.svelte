<script lang="ts">
	import { page } from '$app/state';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { Button } from '$core/components/ui/button';
	import { m } from '$paraglide/messages.js';

	const status = $derived(page.status);
	const message = $derived(page.error?.message ?? m.app_error_default_message());
	const heading = $derived(status === 404 ? m.app_error_not_found_title() : m.app_error_failed_title());
</script>

<AuthShell>
	<AuthStep title={heading} lede={message} gate="closed">
		<AuthPrimary href="/">{m.app_error_go_to_mailbox()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" href="https://thelemail.com">thelemail.com</Button></p>
	</AuthStep>
</AuthShell>
