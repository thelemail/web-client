<script lang="ts">
	import './layout.css';
	import * as Tooltip from '$core/components/ui/tooltip';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import favicon from '$core/assets/favicon-email.svg';
	import { accounts } from '$core/stores/accounts.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { platform } from '$platform';
	import type { NotificationTarget } from '$core/platform/types';
	import { accountTransition } from '$core/stores/accountTransition.svelte';
	import PolicyGuard from '$core/policy/PolicyGuard.svelte';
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

<svelte:head>
	<link rel="icon" href="/favicon.ico" sizes="32x32" />
	<link rel="icon" href={favicon} type="image/svg+xml" />
	<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
</svelte:head>
<Tooltip.Provider delayDuration={350} disableHoverableContent>
	<div data-app-ready>{@render children()}</div>
</Tooltip.Provider>
<AccountTransition />
<PolicyGuard />
