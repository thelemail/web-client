<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { theme } from '$core/stores/theme.svelte';
	import { m } from '$paraglide/messages.js';

	const dark = $derived(theme.resolved === 'dark');
</script>

<Button
	variant="ghost"
	size="icon-sm"
	aria-label={dark ? m.auth_theme_light() : m.auth_theme_dark()}
	onclick={() => theme.set(dark ? 'light' : 'dark')}
>
	<Icon icon={dark ? 'light' : 'dark'} />
</Button>
