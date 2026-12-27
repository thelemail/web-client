<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Avatar } from '$core/components/ui/avatar';
	import { Button } from '$core/components/ui/button';
	import { MotionIcon } from '$core/components/ui/motion-icon';
	import { page } from '$app/state';
	import { auth } from '$core/stores/auth.svelte';
	import { initialsFor } from '$core/mail/initials';
	import { m } from '$paraglide/messages.js';
	import { sectionIdFromPath } from './data';
	import { accountGesture } from './sectionMotion';
	import SettingsSections from './SettingsSections.svelte';
	import ThemeToggle from './ThemeToggle.svelte';

	const slot = $derived(page.params.slot ?? '0');
	const email = $derived(auth.email ?? '');
	const onProfile = $derived(sectionIdFromPath(page.url.pathname) === 'profile');
</script>

<div class="set-nav">
	<div class="nav-top">
		<Button variant="ghost" size="sm" class="set-back" href={`/u/${slot}/mail/inbox`}>
			<Icon icon="back" size={16} />{m.settings_nav_back_to_inbox()}
		</Button>
		<ThemeToggle />
	</div>
	<p class="nav-title">{m.settings_nav_fallback()}</p>
	<nav class="nav-groups" aria-label={m.settings_nav_aria()}><SettingsSections /></nav>
	<a class="nav-account" href={`/u/${slot}/settings/profile`}>
		<Avatar
			initials={initialsFor(auth.fullName, email)}
			src={auth.avatarUrl}
			fit="cover"
			size={32}
			bg="var(--pine-100)"
			fg="var(--pine-700)"
		/>
		<span class="nav-account-tx">
			<b>{auth.fullName || email}</b>
			{#if auth.fullName}<small>{email}</small>{/if}
		</span>
		<MotionIcon name={accountGesture} active={onProfile} size={14} />
	</a>
</div>
