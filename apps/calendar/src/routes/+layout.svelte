<script lang="ts">
	import './layout.css';
	import * as Tooltip from '$core/components/ui/tooltip';
	import PolicyGuard from '$core/policy/PolicyGuard.svelte';
	import BrowserIcons from '$core/components/brand/BrowserIcons.svelte';
	import AccountTransition from '$core/components/AccountTransition.svelte';

	let { children } = $props();
</script>

<BrowserIcons />

<Tooltip.Provider delayDuration={350} disableHoverableContent>
	<div data-app-ready>{@render children()}</div>
</Tooltip.Provider>
<PolicyGuard />
<AccountTransition />
