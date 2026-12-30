<script lang="ts">
	import './layout.css';
	import { page } from '$app/state';
	import * as Tooltip from '$core/components/ui/tooltip';
	import BrowserIcons from '$core/components/brand/BrowserIcons.svelte';
	import PolicyGuard from '$core/policy/PolicyGuard.svelte';
	import { trackActivity } from '$core/auth/activity';

	let { children } = $props();

	$effect(() => trackActivity());
</script>

<BrowserIcons />

<Tooltip.Provider delayDuration={350} disableHoverableContent>
	<div data-app-ready>{@render children()}</div>
</Tooltip.Provider>
{#if page.url.pathname !== '/offline-kit'}<PolicyGuard />{/if}
