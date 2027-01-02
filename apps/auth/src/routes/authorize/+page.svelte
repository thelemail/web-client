<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { delayed } from '$core/async/delayed.svelte';
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import HandoffCard from '$core/auth/form/HandoffCard.svelte';
	import { accountStartUrl, mailStartUrl, productHost } from '$core/products';
	import ReauthDialog from '$core/auth/ReauthDialog.svelte';
	import { ApiCallError } from '$core/api/types';
	import { checkAccountHead } from '$core/auth/account-head';
	import { ensureConverted, hasProductKeys } from '$core/auth/product-keys';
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
	import { setAuthorizeAccount } from '$core/producthandoff/pending';
	import { recoveryDeferred } from '$core/recovery/deferral';
	import { recoveryPath } from '$core/recovery/gate';
	import { headPublication } from '$core/stores/headPublication.svelte';
	import { slotsOf, withSlots } from '$core/producthandoff/slots';
	import { m } from '$paraglide/messages.js';

	const UID_SYNC_WAIT_MS = 4000;
	const fragment = takeAuthorizeFragment();
	let error = $state<string | null>(null);
	let asked = $state.raw<{ origin: string; accountId: string | null; email: string | null } | null>(null);
	let mismatch = $state(false);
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

	function restartSignedIn(): boolean {
		const rec = accounts.byId(authorizeAccount() ?? '');
		if (!rec) return false;
		clearPendingAuthorize();
		window.location.replace(mailStartUrl(rec.accountId, rec.slot));
		return true;
	}

	function failMismatch() {
		mismatch = true;
		fail(asked?.accountId ? m.handoff_auth_other_account() : m.handoff_failed());
	}

	async function signIn(requestId: string, slot: number | null) {
		if (loginTried(requestId)) {
			failMismatch();
			return;
		}
		markLoginTried(requestId);
		const hint = authorizeHint(fragment);
		const intent = authorizeIntent(fragment);
		if (intent === 'recover') await goto(hint ? `/recover?${new URLSearchParams({ email: hint }).toString()}` : '/recover');
		else if (intent === 'register' && slot === null) await goto(`/register${authorizeRegisterQuery(fragment)}`);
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
			asked = { origin: req.descriptor.origin, accountId: expected, email: expected ? (rec?.email ?? authorizeHint(fragment)) : null };
			if (!rec || !(await ready(rec.accountId))) {
				if (expected && asked.email) setAuthorizeTarget(req.descriptor.origin, asked.email);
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
			if (head === 'refused' || head === 'held' || (head === 'unconfirmed' && !(await hasProductKeys(rec.accountId)))) {
				fail(head === 'refused' ? m.account_head_refused_body() : m.account_head_held());
				return;
			}
			if (head === 'verified') {
				await settlePostQuantum(rec.accountId);
				converting = rec.accountId;
				if (!(await ensureConverted(rec.accountId))) {
					fail(m.handoff_auth_unavailable());
					return;
				}
				if (auth.recoveryEnabledFor(rec.accountId) === false && !recoveryDeferred(rec.accountId)) {
					setAuthorizeAccount(rec.accountId);
					await goto(recoveryPath(rec.slot));
					return;
				}
				await Promise.race([syncAddressUids(rec.accountId), new Promise((resolve) => setTimeout(resolve, UID_SYNC_WAIT_MS))]);
			}
			const callback = await grantRequest(rec.accountId, req);
			const route = authorizeRoute();
			clearPendingAuthorize();
			window.location.replace(withSlots(callback, rec.slot, slotsOf(accounts.list), route));
		} catch (err) {
			if (!asked && restartSignedIn()) return;
			const code = err instanceof ApiCallError ? err.envelope?.error?.code : undefined;
			if (code === 'handoff_account_mismatch') failMismatch();
			else fail(m.handoff_auth_invalid());
		}
	}
</script>

{#snippet account(_: string)}<span class="mono">{asked?.email}</span>{/snippet}
{#snippet expectedLede()}<Rich text={m.handoff_auth_expected_sentence()} tags={{ account }} />{/snippet}

<AuthShell strip={false}>
	{#if error}
		<AuthStep title={m.handoff_title()} lede={mismatch && asked?.email ? expectedLede : error} gate="closed" alert>
			{#if mismatch && asked}
				{#if asked.email}
					<AuthPrimary href={accountStartUrl(asked.origin, { hint: asked.email })}>{m.handoff_auth_sign_in_expected()}</AuthPrimary>
				{:else}
					<AuthPrimary href={accountStartUrl(asked.origin, asked.accountId ? { account: asked.accountId } : {})}>{m.handoff_restart()}</AuthPrimary>
				{/if}
				{#if asked.accountId}
					<p class="af-row"><Button variant="link" href={accountStartUrl(asked.origin)}>{m.handoff_auth_use_other()}</Button></p>
				{/if}
			{/if}
		</AuthStep>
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
