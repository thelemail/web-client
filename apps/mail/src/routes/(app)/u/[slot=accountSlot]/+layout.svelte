<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { lifecycle } from '$core/lifecycle/lifecycle.svelte';
	import { keepLogSynced } from '$core/directory/tlog/background-sync';
	import { realtime } from '$core/realtime/realtime.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { followAccountSlot } from '$core/stores/follow-slot.svelte';
	import { keystore } from '$core/keystore/keystore-client';
	import { auth } from '$core/stores/auth.svelte';
	import { platform } from '$platform';
	import MirrorScopePrompt from '$core/mail/MirrorScopePrompt.svelte';
	import ReauthDialog from '$core/auth/ReauthDialog.svelte';
	import { mailbox } from '$core/stores/mailbox.svelte';
	import { mailSearch } from '$core/stores/search.svelte';
	import { searchRuntime } from '$core/search/lazy';
	import { afterBoot } from '$core/async/idle';
	import { reindexBlockedSenders } from '$core/mail/blockedSenders';

	let { children, data } = $props();

	const accountId = $derived(data.accountId);
	const slot = $derived(data.slot);

	followAccountSlot(
		() => accountId,
		() => slot
	);

	$effect(() => {
		lifecycle.setAccount(accountId);
	});

	$effect(() => {
		if (!auth.sessionLost(accountId)) return;
		const want = untrack(() => encodeURIComponent(page.url.pathname + page.url.search));
		void goto(`/login?slot=${slot}&redirect=${want}`);
	});

	onMount(() => realtime.start());

	onMount(keepLogSynced);

	$effect(() => mailSearch.start(accountId));

	$effect(() => {
		const id = accountId;
		return afterBoot(() => void reindexBlockedSenders(id));
	});

	$effect(() => searchRuntime.attach(accountId, () => auth.mailOnlyFor(accountId)));

	onMount(() => {
		const mirror = platform.mirror;
		if (!mirror) return;

		void (async () => {
			try {
				await mirror.open(data.accountId);
				const token = auth.getAccessToken(data.accountId);
				if (token) await mirror.startSync(data.accountId, token);
			} catch (err) {
				console.warn('mirror: could not start', err);
			}
		})();

		const pushToken = async () => {
			await auth.ensureFreshToken(data.accountId);
			const token = auth.getAccessToken(data.accountId);
			if (token) await mirror.setToken(data.accountId, token).catch(() => {});
		};
		const pushTimer = setInterval(() => void pushToken(), 60_000);

		const unsubscribe = mirror.onChanged?.((accountId) => {
			if (accountId !== data.accountId) return;
			void mailbox.refreshLoaded();
		});

		const unsubscribeExpired = mirror.onTokenExpired?.((accountId) => {
			if (accountId !== data.accountId) return;
			void (async () => {
				if (await auth.tryRefresh(accountId)) await pushToken();
			})();
		});

		return () => {
			clearInterval(pushTimer);
			unsubscribe?.();
			unsubscribeExpired?.();
			void mirror.stopWatch(data.accountId).catch(() => {});
		};
	});

	onMount(() => {
		const unsubscribe = keystore.subscribe((msg) => {
			if (msg.type === 'clearedAll') {
				void goto('/login');
			} else if (msg.type === 'cleared' && msg.accountId === data.accountId) {
				const remaining = accounts.list.find((r) => r.accountId !== msg.accountId);
				void goto(remaining ? `/u/${remaining.slot}/mail/inbox` : '/login');
			}
		});
		return unsubscribe;
	});
</script>

{@render children()}

<MirrorScopePrompt accountId={data.accountId} />
<ReauthDialog />
