<script lang="ts">
	import './lifecycle.css';
	import type { Snippet } from 'svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import { Button } from '$core/components/ui/button';
	import { m } from '$paraglide/messages.js';

	let { backHref, children }: { backHref?: string; children: Snippet } = $props();
</script>

{#snippet back()}
	<Button variant="outline" size="sm" href={backHref}>{m.lc_shell_back_to_mailbox()}</Button>
{/snippet}

<AuthShell action={backHref ? back : undefined}>{@render children()}</AuthShell>
