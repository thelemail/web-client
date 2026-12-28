<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '$core/components/ui/button';
	import * as Dialog from '$core/components/ui/dialog';
	import { m } from '$paraglide/messages.js';
	import { keepPolicyFresh, policyMonitor } from './status.svelte';

	let later = $state(false);
	let busy = $state(false);
	let failed = $state(false);

	const asking = $derived(busy || failed || policyMonitor.resetRequired);

	onMount(keepPolicyFresh);

	async function accept() {
		busy = true;
		failed = false;
		try {
			failed = !(await policyMonitor.acceptNewRoot());
		} catch (e) {
			console.warn('crypto policy reset failed', e);
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

{#if asking && !later}
	<Dialog.Root
		bind:open={
			() => true,
			(open) => {
				if (!open && !busy) later = true;
			}
		}
	>
		<Dialog.Content
			alert
			showCloseButton={false}
			escapeKeydownBehavior={busy ? 'ignore' : 'close'}
			interactOutsideBehavior="ignore"
		>
			<Dialog.Header icon="privacy">
				<Dialog.Title>{m.crypto_trust_reset_title()}</Dialog.Title>
			</Dialog.Header>
			<div class="dialog-body">
				<Dialog.Description>{m.crypto_trust_reset_body()}</Dialog.Description>
			</div>
			{#if failed}
				<div class="dialog-err" role="alert">{m.crypto_trust_reset_failed()}</div>
			{/if}
			<Dialog.Footer>
				<Button variant="neutral" disabled={busy} onclick={() => (later = true)}>{m.crypto_trust_reset_later()}</Button>
				<Button variant="primary" {busy} busyLabel={m.common_loading()} onclick={accept}>{m.crypto_trust_reset_continue()}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
