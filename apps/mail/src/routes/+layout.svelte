<script lang="ts">
	import './layout.css';
	import * as Tooltip from '$core/components/ui/tooltip';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import BrowserIcons from '$core/components/brand/BrowserIcons.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { platform } from '$platform';
	import type { NotificationTarget } from '$core/platform/types';
	import { accountTransition } from '$core/stores/accountTransition.svelte';
	import AccountTransition from '$core/components/AccountTransition.svelte';

	let { children } = $props();

	function openFromNotification(target: NotificationTarget) {
		const record = accounts.byId(target.accountId);
		if (!record) return;
		const path = `/u/${record.slot}/mail/inbox/${encodeURIComponent(target.messageId)}`;
		if (auth.accountId === record.accountId) {
			void goto(path);
			return;
		}
		void accountTransition.run('switch', record.email ?? null, async () => {
			auth.activate(record.accountId);
			await goto(path);
		});
	}

	onMount(() => {
		const notifications = platform.notifications;
		if (!notifications) return;
		const drain = async () => {
			const target = await notifications.takeOpened().catch(() => null);
			if (target) openFromNotification(target);
		};
		void drain();
		return notifications.onOpened(() => void drain());
	});
</script>

<BrowserIcons />

<Tooltip.Provider delayDuration={350} disableHoverableContent>
	<div data-app-ready>{@render children()}</div>
</Tooltip.Provider>
<AccountTransition />
