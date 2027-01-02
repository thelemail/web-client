<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { signInAtAuth, unlockAtAuth } from '$core/custody/unlock';
	import { localForkPath } from '$core/fork';
	import { appOrigin, productHost } from '$core/products';
	import { accounts } from '$core/stores/accounts.svelte';
	import { m } from '$paraglide/messages.js';
	import { startFor } from './fallback';
	import { addressHint, parseIntent } from './pending';
	import { recoverAtAuth, recoverUrl } from './recover';
	import { markAuthTab } from './tab';

	const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
	history.replaceState(null, '', window.location.pathname);
	let error = $state<string | null>(null);
	const hint = addressHint(params.get('hint'));
	const intent = parseIntent(params.get('intent'));
	const copy = $derived.by(() => {
		const host = productHost('auth');
		if (intent === 'register') return { title: m.handoff_to_auth_register_title(), lede: m.handoff_to_auth_register_lede({ host }) };
		if (intent === 'recover') return { title: m.handoff_to_auth_recover_title(), lede: m.handoff_to_auth_recover_lede({ host }) };
		return { title: m.handoff_start_title(), lede: m.handoff_start_lede({ host }) };
	});

	async function inTab(accountId: string | null, route: string): Promise<never> {
		window.opener = null;
		markAuthTab();
		await accounts.load();
		return accountId ? unlockAtAuth(accountId, route) : signInAtAuth(route);
	}

	async function open(accountId: string | null, route: string): Promise<void> {
		if (params.get('tab') === '1') return inTab(accountId, route);
		if (intent === 'recover') return recoverAtAuth(hint);
		if (!accountId && hint) return signInAtAuth(route, hint);
		if (accountId) {
			await accounts.load();
			const known = accounts.byId(accountId);
			if (known) return goto(localForkPath(route, known.slot), { replace: true });
		}
		return startFor(accountId, route, intent === 'register' ? intent : undefined);
	}

	onMount(() => {
		const account = params.get('account');
		const accountId = account && /^[0-9a-f-]{36}$/.test(account) ? account : null;
		void open(accountId, params.get('route') ?? '/').catch(() => {
			if (intent === 'recover') return window.location.replace(recoverUrl(hint));
			error = m.handoff_failed();
		});
	});
</script>

<AuthShell>
	{#if error}
		<AuthStep title={m.handoff_title()} lede={error} gate="closed" alert>
			<AuthPrimary href={appOrigin()}>{m.cal_fork_back()}</AuthPrimary>
		</AuthStep>
	{:else}
		<HandoffCard
			title={copy.title}
			lede={copy.lede}
			to={productHost('auth')}
			retry={() => location.assign(appOrigin())}
		/>
	{/if}
</AuthShell>
