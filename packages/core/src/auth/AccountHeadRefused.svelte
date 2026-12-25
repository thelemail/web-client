<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import AuthShell from '$core/auth/AuthShell.svelte';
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
	<div class="card">
		<div class="card-surface" role="alert">
			<div class="card-head">
				<h1>{m.account_head_refused_title()}</h1>
				<p>{m.account_head_refused_body()}</p>
			</div>
			<Button variant="primary" size="lg" block onclick={retry} busy={busy === 'retry'} busyLabel={m.handoff_retry()}>{m.handoff_retry()}</Button>
			<p class="af-row"><button type="button" class="af-link muted" onclick={signOut}>{m.settings_security_sign_out()}</button></p>
		</div>
	</div>
</AuthShell>
