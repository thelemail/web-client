<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { delayed } from '$core/async/delayed.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import { accountStartUrl, productHost } from '$core/products';
	import ReauthDialog from '$core/auth/ReauthDialog.svelte';
	import { ApiCallError } from '$core/api/types';
	import { checkAccountHead } from '$core/auth/account-head';
	import { ensureConverted } from '$core/auth/product-keys';
	import { settlePostQuantum } from '$core/keys/pqActivation';
	import { syncAddressUids } from '$core/keys/uid-sync';
	import { accounts } from '$core/stores/accounts.svelte';
	import { auth } from '$core/stores/session.svelte';
	import {
		authorizeAccount,
		authorizeHint,
		authorizeIntent,
		authorizeRegisterQuery,
		authorizeRoute,
		clearPendingAuthorize,
		grantRequest,
		locateRequest,
		loginTried,
		markLoginTried,
		setAuthorizeTarget,
		takeAuthorizeFragment
	} from '$core/producthandoff/authorize';
	import { headPublication } from '$core/stores/headPublication.svelte';
	import { slotsOf, withSlots } from '$core/producthandoff/slots';
	import { m } from '$paraglide/messages.js';

	const UID_SYNC_WAIT_MS = 4000;
	const fragment = takeAuthorizeFragment();
	let error = $state<string | null>(null);
	let converting = $state<string | null>(null);

	const publication = $derived(converting ? headPublication.status(converting) : null);
	const waiting = delayed(() => publication !== null);
	const status = $derived.by(() => {
		if (!waiting.visible) return null;
		return publication === 'delayed' ? m.head_publication_delayed() : m.head_publication_waiting();
	});

	onMount(() => {
		void run();
	});

	async function ready(accountId: string): Promise<boolean> {
		return (await auth.tryRefresh(accountId)) && (await auth.ensureVaultUnlocked(accountId));
	}

	function fail(message: string) {
		clearPendingAuthorize();
		error = message;
	}

	async function signIn(requestId: string, slot: number | null) {
		if (loginTried(requestId)) {
			fail(m.handoff_auth_other_account());
			return;
		}
		markLoginTried(requestId);
		const hint = authorizeHint(fragment);
		if (authorizeIntent(fragment) === 'register' && slot === null) await goto(`/register${authorizeRegisterQuery(fragment)}`);
		else if (slot !== null) await goto(`/login?slot=${slot}`);
		else if (hint) await goto(`/login?${new URLSearchParams({ hint }).toString()}`);
		else await goto('/login');
	}

	async function run() {
		if (!fragment) {
			fail(m.handoff_auth_invalid());
			return;
		}
		try {
			const req = await locateRequest(fragment);
			const expected = req.descriptor.expectedAccountId;
			const signedIn = authorizeAccount();
			if (expected && signedIn && signedIn !== expected) {
				clearPendingAuthorize();
				window.location.replace(accountStartUrl(req.descriptor.origin, { account: signedIn }));
				return;
			}
			const chosen = loginTried(req.requestId) && auth.accountId ? accounts.byId(auth.accountId) : null;
			const rec = expected ? accounts.byId(expected) : chosen;
			if (!rec || !(await ready(rec.accountId))) {
				const email = rec?.email ?? authorizeHint(fragment);
				if (expected && email) setAuthorizeTarget(req.descriptor.origin, email);
				await signIn(req.requestId, rec?.slot ?? null);
				return;
			}
			auth.activate(rec.accountId);
			await auth.loadProfile(rec.accountId);
			if (auth.deletionFor(rec.accountId)) {
				await goto(`/u/${rec.slot}/deletion-pending`);
				return;
			}
			const head = await checkAccountHead(rec.accountId);
			if (head !== 'verified') {
				fail(head === 'refused' ? m.account_head_refused_body() : m.account_head_held());
				return;
			}
			await settlePostQuantum(rec.accountId);
			converting = rec.accountId;
			if (!(await ensureConverted(rec.accountId))) {
				fail(m.handoff_auth_unavailable());
				return;
			}
			await Promise.race([syncAddressUids(rec.accountId), new Promise((resolve) => setTimeout(resolve, UID_SYNC_WAIT_MS))]);
			const callback = await grantRequest(rec.accountId, req);
			const route = authorizeRoute();
			clearPendingAuthorize();
			window.location.replace(withSlots(callback, rec.slot, slotsOf(accounts.list), route));
		} catch (err) {
			const code = err instanceof ApiCallError ? err.envelope?.error?.code : undefined;
			fail(code === 'handoff_account_mismatch' ? m.handoff_auth_other_account() : m.handoff_auth_invalid());
		}
	}
</script>

<AuthShell strip={false}>
	{#if error}
		<AuthStep title={m.handoff_title()} lede={error} gate="closed" alert />
	{:else}
		<HandoffCard
			title={m.handoff_return_title()}
			lede={m.handoff_return_lede({ host: productHost('app') })}
			to={productHost('app')}
			secure="from"
			{status}
		/>
	{/if}
</AuthShell>

<ReauthDialog />
