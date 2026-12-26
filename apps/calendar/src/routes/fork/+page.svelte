<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { adoptFork, ForkError, localForkPath } from '$core/fork';
	import { getPersistentHalf } from '$core/api/auth';
	import { keystore } from '$core/keystore/keystore-client';
	import { accounts } from '$core/stores/accounts.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { appOrigin } from '$core/products';
	import { m } from '$paraglide/messages.js';

	let error = $state<string | null>(null);

	onMount(() => {
		void run();
	});

	async function rememberVault(accountId: string) {
		try {
			const { serverHalf } = await getPersistentHalf(accountId);
			await keystore.enrollPersistent({ accountId, serverHalf });
		} catch {
			return;
		}
	}

	async function run() {
		try {
			const adopted = await adoptFork(window.location.hash);
			const existing = accounts.byId(adopted.accountId);
			const now = Date.now();
			const slot = existing?.slot ?? accounts.allocateSlot();
			await accounts.upsert({
				accountId: adopted.accountId,
				slot,
				email: adopted.email,
				addedAt: existing?.addedAt ?? now,
				lastActiveAt: now
			});
			auth.activate(adopted.accountId);
			await rememberVault(adopted.accountId);
			history.replaceState(null, '', '/fork');
			const target = localForkPath(adopted.redirect, slot);
			await goto(target, { replace: true });
		} catch (err) {
			history.replaceState(null, '', '/fork');
			error = err instanceof ForkError ? err.message : m.cal_fork_failed();
		}
	}
</script>

{#if error}
	<AuthShell>
		<AuthStep title={m.cal_fork_title()} lede={error} gate="closed" alert>
			<AuthPrimary href={appOrigin()}>{m.cal_fork_back()}</AuthPrimary>
		</AuthStep>
	</AuthShell>
{/if}
