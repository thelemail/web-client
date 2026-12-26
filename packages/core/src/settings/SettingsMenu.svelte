<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import * as Dialog from '$core/components/ui/dialog';
	import { page } from '$app/state';
	import { m } from '$paraglide/messages.js';
	import SettingsSections from './SettingsSections.svelte';

	let open = $state(false);

	const slot = $derived(page.params.slot ?? '0');
</script>

<Button
	variant="ghost"
	size="icon-sm"
	aria-label={m.settings_menu_open()}
	aria-haspopup="dialog"
	aria-expanded={open}
	onclick={() => (open = true)}
>
	<Icon icon="menu" size={18} />
</Button>

<Dialog.Root bind:open>
	<Dialog.Content size="sm" class="settings-menu">
		<Dialog.Header><Dialog.Title>{m.settings_nav_fallback()}</Dialog.Title></Dialog.Header>
		<nav class="nav-groups" aria-label={m.settings_nav_aria()}>
			<Button variant="ghost" size="sm" class="set-back" href={`/u/${slot}/mail/inbox`}>
				<Icon icon="back" size={16} />{m.settings_nav_back_to_inbox()}
			</Button>
			<SettingsSections onpick={() => (open = false)} />
		</nav>
	</Dialog.Content>
</Dialog.Root>
