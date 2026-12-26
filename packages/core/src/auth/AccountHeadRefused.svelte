<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { Button } from '$core/components/ui/button';
	import { auth } from '$core/stores/session.svelte';
	import { m } from '$paraglide/messages.js';

	let busy = $state<'retry' | 'signout' | null>(null);

	async function retry() {
		if (busy) return;
		busy = 'retry';
		try {
			await refreshAll();
		} finally {
			busy = null;
		}
	}

	async function signOut() {
		if (busy) return;
		busy = 'signout';
		try {
			await auth.logout();
		} finally {
			await goto('/login');
		}
	}
</script>

<AuthShell strip={false}>
	<AuthStep title={m.account_head_refused_title()} lede={m.account_head_refused_body()} gate="closed" alert>
		<AuthPrimary onclick={retry} busy={busy === 'retry'} busyLabel={m.handoff_retry()}>{m.handoff_retry()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" onclick={signOut}>{m.settings_security_sign_out()}</Button></p>
	</AuthStep>
</AuthShell>
