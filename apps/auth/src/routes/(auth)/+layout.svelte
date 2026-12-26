<script lang="ts">
	import AuthShell from '$core/auth/AuthShell.svelte';
	import { advanceOnNavigate } from '$core/auth/advance';

	let { children } = $props();

	advanceOnNavigate();
</script>

<AuthShell>{@render children()}</AuthShell>
