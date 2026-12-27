<script lang="ts">
	import { Button } from '$core/components/ui/button';
	import { MotionIcon } from '$core/components/ui/motion-icon';
	import { settingsDraft } from '$core/stores/settingsDraft.svelte';
	import { theme } from '$core/stores/theme.svelte';
	import { m } from '$paraglide/messages.js';
	import { themeGesture } from './sectionMotion';

	const dark = $derived(theme.resolved === 'dark');
</script>

<Button
	variant="ghost"
	size="icon-sm"
	tooltip={dark ? m.settings_theme_to_light() : m.settings_theme_to_dark()}
	onclick={() => settingsDraft.setTheme(dark ? 'light' : 'dark')}
>
	<MotionIcon name={themeGesture} active={!dark} size={17} />
</Button>
