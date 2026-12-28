<script lang="ts">
	import { cryptoPolicyMessage } from '$core/policy/messages';
	import { Checkbox } from '$core/components/ui/checkbox';
	import { goto } from '$app/navigation';
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import { passwordReqs } from '$core/auth/password-policy';
	import TextField from '$core/auth/form/TextField.svelte';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import PasswordChecks from '$core/auth/form/PasswordChecks.svelte';
	import WorkSteps from '$core/auth/form/WorkSteps.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import { handleSuggestions } from '$core/auth/handle-suggestions';
	import PlanStep from '$core/auth/PlanStep.svelte';
	import PaymentStep from '$core/auth/PaymentStep.svelte';
	import {
		findPlan,
		planFromQuery,
		planTotal,
		pricePerPeriod,
		periodFromQuery,
		type PlanSelection
	} from '$core/auth/plans';
	import { performLogin } from '$core/auth/perform-login';
	import { createProofOfWork, withProofOfWork } from '$core/auth/proof-of-work';
	import type { PlanCode } from '$core/api/billing';
	import { delayed } from '$core/async/delayed.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import AccountSwitch from '$core/auth/AccountSwitch.svelte';
	import AddressRow from '$core/auth/AddressRow.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import { checkAddressAvailability, registrationInit, register } from '$core/api/auth';
	import { endSignupSession, signupSession } from '$core/auth/signup-session';
	import { ApiCallError } from '$core/api/types';
	import { keystore } from '$core/keystore/keystore-client';
	import { auth } from '$core/stores/session.svelte';
	import { platformDomains } from '$core/stores/platformDomains.svelte';
	import { Button } from '$core/components/ui/button';
	import { Chip } from '$core/components/ui/chip';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';
	import type { RegisterCheckout } from './register-checkout';

	let {
		afterRegister,
		checkout,
		remember = false
	}: {
		afterRegister: (slot: number) => Promise<unknown>;
		checkout: (slot: number, order: RegisterCheckout) => Promise<unknown>;
		remember?: boolean;
	} = $props();

	const addMode = $derived(page.url.searchParams.get('addAccount') === '1');
	const signInHref = $derived.by(() => {
		const q = new URLSearchParams();
		if (addMode) q.set('addAccount', '1');
		const back = page.url.searchParams.get('redirect');
		if (back) q.set('redirect', back);
		const s = q.toString();
		return s ? `/login?${s}` : '/login';
	});
	const acquisitionSource = page.url.searchParams.get('src') ?? 'register';
	const preselectedPeriod = periodFromQuery(page.url.searchParams.get('billing'));
	const preselected = planFromQuery(page.url.searchParams.get('plan'), preselectedPeriod);

	const HANDLE_RE = /^[a-z0-9]([a-z0-9._-]{1,28})[a-z0-9]$/;

	let step = $state<0 | 2 | 3 | 4>(0);
	let part = $state<'address' | 'details'>('address');
	let terms = $state(false);
	let stage = $state(0);
	let paid = $state(preselected !== null);
	let fullName = $state('');
	let handle = $state('');
	const mailDomain = $derived(platformDomains.default);
	const address = $derived(`${handle}@${mailDomain}`);
	let pw = $state('');
	let confirm = $state('');
	let sel = $state<PlanSelection>(
		preselected ?? { product: 'personal', tier: null, seats: 3, period: preselectedPeriod }
	);

	let submitting = $state(false);
	let leaving = $state(false);
	let submitError = $state<string | null>(null);

	onDestroy(() => {
		pw = '';
		confirm = '';
	});

	let status = $state<'idle' | 'invalid' | 'checking' | 'taken' | 'available' | 'unknown'>('idle');
	const checking = delayed(() => status === 'checking');

	const proof = createProofOfWork();

	$effect(() => {
		if (step === 0 && part === 'details') untrack(() => proof.prepare(address));
	});

	$effect(() => () => proof.dispose());

	let suggestions = $state<string[]>([]);

	$effect(() => {
		const h = handle.trim().toLowerCase();
		suggestions = [];
		if (!h) {
			status = 'idle';
			return;
		}
		const valid = HANDLE_RE.test(h);
		status = valid ? 'checking' : 'idle';
		let cancelled = false;
		const timer = setTimeout(async () => {
			if (!valid) {
				status = 'invalid';
				return;
			}
			try {
				const { available } = await checkAddressAvailability(h, signupSession());
				if (cancelled) return;
				status = available ? 'available' : 'taken';
				if (!available) void suggest(h, () => cancelled);
			} catch {
				if (!cancelled) status = 'unknown';
			}
		}, 400);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});

	async function suggest(h: string, stale: () => boolean) {
		const candidates = handleSuggestions(h).filter((c) => HANDLE_RE.test(c));
		const results = await Promise.all(
			candidates.map((c) =>
				checkAddressAvailability(c, signupSession())
					.then((r) => r.available)
					.catch(() => false)
			)
		);
		if (stale()) return;
		suggestions = candidates.filter((_, i) => results[i]).slice(0, 3);
	}

	const totalSteps = $derived(paid ? 4 : 3);
	const product = $derived(findPlan(sel).product);
	const audience = $derived(paid ? product.id : 'personal');

	const heading = $derived.by(() => {
		if (audience === 'family') return m.auth_register_heading_family();
		if (audience === 'business') return m.auth_register_heading_business();
		return m.auth_register_heading_personal();
	});

	const nameReady = $derived(fullName.trim().length > 0 && fullName.trim().length <= 120);
	const domainReady = $derived(platformDomains.loaded && mailDomain.length > 0);
	const handleReady = $derived((status === 'available' || status === 'unknown') && domainReady);
	const addressReady = $derived(handleReady && nameReady);

	const allMet = $derived(passwordReqs(pw).every((r) => r.met));
	const matches = $derived(confirm.length > 0 && confirm === pw);
	const mismatch = $derived(confirm.length > 0 && confirm !== pw);
	const passwordReady = $derived(allMet && matches);
	const confirmBad = $derived(mismatch && !pw.startsWith(confirm));
	const handleTone = $derived(
		status === 'invalid' || status === 'taken'
			? 'bad'
			: checking.visible
				? 'busy'
				: status === 'available'
					? 'ok'
					: 'hint'
	);
	const confirmTone = $derived(confirmBad ? 'bad' : matches ? 'ok' : 'hint');
	const canCreate = $derived(addressReady && passwordReady && (paid || terms));
	const workLines = $derived([m.auth_s_work_keys(), m.auth_s_work_account(), m.auth_s_work_open()]);

	function showAddress() {
		advance(() => {
			part = 'address';
			submitError = null;
		});
	}

	function showDetails() {
		advance(() => {
			step = 0;
			part = 'details';
		});
	}

	function show(next: 2 | 3) {
		advance(() => {
			step = next;
			submitError = null;
		});
	}

	function submitAddress() {
		if (handleReady) showDetails();
	}

	const planLabel = $derived.by(() => {
		if (!paid) return null;
		const { tier } = findPlan(sel);
		return tier
			? m.auth_register_plan_label({
					plan: tier.name,
					price: pricePerPeriod(planTotal(sel), sel.period)
				})
			: null;
	});

	function planCodeFor(selection: PlanSelection): PlanCode | null {
		const { tier } = findPlan(selection);
		if (!tier) return null;
		return tier.id.replace(/-/g, '_') as PlanCode;
	}

	function registerErrorMessage(err: unknown): string {
		const refused = cryptoPolicyMessage(err);
		if (refused) return refused;
		if (err instanceof ApiCallError && (err.status === 503 || err.status === 429)) {
			return m.auth_register_busy_error();
		}
		return err instanceof Error ? err.message : m.auth_register_failed();
	}

	function choosePaid() {
		advance(() => {
			paid = true;
			if (part === 'details') step = 2;
		});
	}

	function chooseFree() {
		advance(() => {
			paid = false;
			sel = { product: 'personal', tier: null, seats: 3, period: sel.period };
			step = 0;
		});
	}

	function continueFromPassword() {
		if (!canCreate) return;
		if (!paid) {
			void createFree();
			return;
		}
		show(planCodeFor(sel) ? 3 : 2);
	}

	async function registerAndLogin(): Promise<number | null> {
		const email = address;
		const password = pw;
		const plan = paid ? planCodeFor(sel) : null;
		stage = 0;
		try {
			const start = await keystore.opaqueStartRegistration({ email, password });
			const init = await withProofOfWork(proof, email, (payload) =>
				registrationInit({ email, registrationRequest: start.registrationRequest, proof: payload })
			);
			const finish = await keystore.opaqueFinishRegistration({
				operationId: start.operationId,
				accountId: init.accountId,
				registrationResponse: init.registrationResponse
			});
			if (!finish.ok) {
				throw new Error(m.auth_register_keys_failed());
			}
			stage = 1;
			await register(
				{
					email,
					fullName: fullName.trim(),
					registrationId: init.registrationId,
					opaqueRecord: finish.opaqueRecord,
					wrappedMasterKey: finish.wrappedMasterKey,
					masterKeyId: finish.masterKeyId,
					opaqueParamsVersion: finish.opaqueParamsVersion,
					publicKey: finish.publicKey,
					encryptedPrivateKey: finish.encryptedPrivateKey,
					plan: plan ?? undefined,
					source: acquisitionSource
				},
				signupSession()
			);
			endSignupSession();
			await keystore.opaqueFinalizeRegister({ operationId: start.operationId, accountId: init.accountId });
		} catch (err) {
			advance(() => {
				submitError = registerErrorMessage(err);
				submitting = false;
			});
			return null;
		}
		stage = 2;
		try {
			const outcome = await performLogin({ email, password, rememberMe: remember });
			if (outcome.status !== 'complete') {
				throw new Error('unexpected two-factor challenge on a fresh account');
			}
			advance(() => (leaving = true));
			return outcome.result.slot;
		} catch {
			leaveToSignIn();
			return null;
		}
	}

	async function createFree() {
		if (submitting || !canCreate) return;
		submitError = null;
		advance(() => (submitting = true));
		const slot = await registerAndLogin();
		if (slot === null) return;
		try {
			await afterRegister(slot);
		} catch {
			leaveToSignIn();
		}
	}

	function leaveToSignIn() {
		advance(() => {
			pw = '';
			confirm = '';
			leaving = false;
			submitting = false;
			step = 4;
		});
	}

	async function submitRegistration() {
		if (submitting || !passwordReady) return;
		const planCode = planCodeFor(sel);
		if (!planCode) {
			show(2);
			return;
		}
		submitting = true;
		submitError = null;
		const slot = await registerAndLogin();
		if (slot === null) return;

		try {
			await checkout(slot, {
				planCode,
				interval: sel.period,
				seats: product.perMailbox ? sel.seats : undefined,
				workspaceType: product.id
			});
		} catch {
			leaveToSignIn();
		}
	}
</script>

<svelte:head>
	<title>{m.auth_register_page_title()}</title>
</svelte:head>
{#snippet mono(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet bold(t: string)}<b>{t}</b>{/snippet}
{#snippet addressTag(_: string)}<span class="mono">{address}</span>{/snippet}
{#snippet terms_(t: string)}<a href="https://thelemail.com/terms" target="_blank" rel="noopener">{t}</a>{/snippet}
{#snippet privacy(t: string)}<a href="https://thelemail.com/privacy" target="_blank" rel="noopener">{t}</a>{/snippet}
{#snippet domainSuffix()}@{mailDomain}{/snippet}
{#snippet freeLink()}
	<Button variant="link" disabled={submitting} onclick={chooseFree}>{m.auth_register_free_instead()}</Button>
{/snippet}
{#snippet addressLede()}
	{#if audience === 'family'}<Rich text={m.auth_register_lede_family({ domain: mailDomain })} tags={{ domain: mono }} />
	{:else if audience === 'business'}<Rich text={m.auth_register_lede_business({ domain: mailDomain })} tags={{ domain: mono }} />
	{:else}{m.auth_register_address_sub()}{/if}
{/snippet}
{#snippet workingLede()}<Rich text={m.auth_register_working_for({ address })} tags={{ b: mono }} />{/snippet}
{#snippet submittedLede()}<Rich text={m.auth_s_submitted()} tags={{ address: addressTag }} />{/snippet}

{#if step === 0 && !paid && (submitting || leaving)}
	<AuthStep
		title={leaving ? m.auth_register_ready_title() : m.auth_register_working_title()}
		lede={workingLede}
		steps={{ total: totalSteps, current: totalSteps - 1 }}
		gate={leaving ? 'open' : 'half'}
	>
		<WorkSteps lines={workLines} at={leaving ? workLines.length : stage} />
		<Status tone={leaving ? 'ok' : 'hint'} reserve="tall">{leaving ? m.auth_register_ready_line() : m.auth_s_work_note()}</Status>
	</AuthStep>
{:else if step === 0 && part === 'address'}
	<AuthStep title={heading} lede={addressLede} width="wide" steps={{ total: totalSteps, current: 0 }} gate="closed" onsubmit={submitAddress}>
		{#if addMode && auth.email}<Note>{m.auth_s_add_note()}</Note>{/if}
		<TextField
			id="register-handle"
			bind:value={handle}
			label={m.auth_register_username_label()}
			placeholder={m.auth_s_handle_placeholder()}
			mono
			maxlength={30}
			invalid={status === 'invalid' || status === 'taken'}
			describedby="register-handle-msg"
			focus
			normalize={(raw) => raw.toLowerCase().replace(/\s+/g, '')}
			suffix={domainReady ? domainSuffix : undefined}
		/>
		<div class="af-handle-slot">
			<Status id="register-handle-msg" tone={handleTone}>
				{#if status === 'invalid'}{m.auth_s_handle_invalid()}
				{:else if status === 'taken'}{suggestions.length > 0 ? m.auth_register_handle_taken_pick({ address }) : m.auth_s_handle_taken({ address })}
				{:else if checking.visible}{m.auth_register_handle_checking()}
				{:else if status === 'available'}{m.auth_s_handle_free({ address })}
				{:else if status === 'unknown'}<Rich text={m.auth_register_handle_available({ address })} tags={{ b: mono }} />
				{:else}{m.auth_register_handle_hint()}{/if}
			</Status>
			{#if status === 'taken' && suggestions.length > 0}
				<div class="af-chips">
					{#each suggestions as s (s)}
						<Chip class="af-chip" size="sm" onclick={() => (handle = s)}>{s}</Chip>
					{/each}
				</div>
			{/if}
		</div>
		<AuthPrimary type="submit" disabled={!handleReady}>{m.common_continue()}</AuthPrimary>
		<AccountSwitch />
		{#if paid}
			<p class="af-row">{@render freeLink()}</p>
		{:else}
			<div class="af-facts">
				<p><Rich text={m.auth_register_free_facts()} tags={{ b: bold }} /></p>
				<Button variant="link" onclick={choosePaid}>{m.auth_register_paid_instead()}</Button>
			</div>
		{/if}
	</AuthStep>
{:else if step === 0}
	<AuthStep
		title={m.auth_register_details_title()}
		lede={m.auth_register_details_sub()}
		width="wide"
		compact
		steps={{ total: totalSteps, current: 1 }}
		gate="ajar"
		onsubmit={continueFromPassword}
	>
		<AddressRow {address} disabled={submitting} onchange={showAddress} />
		<div class="field">
			<TextField
				id="register-name"
				bind:value={fullName}
				label={m.auth_register_name_label()}
				autocomplete="name"
				maxlength={120}
				describedby="register-name-hint"
				focus
			/>
			<p class="af-fine" id="register-name-hint">{m.auth_s_name_hint()}</p>
		</div>
		<div class="field">
			<PasswordField id="register-password" label={m.common_password()} bind:value={pw} autocomplete="new-password" disabled={submitting} />
			<PasswordChecks {pw} />
		</div>
		<div class="field">
			<PasswordField
				id="register-confirm"
				label={m.auth_register_confirm_label()}
				bind:value={confirm}
				autocomplete="new-password"
				invalid={confirmBad}
				describedby="register-confirm-msg"
				disabled={submitting}
			/>
			<Status id="register-confirm-msg" tone={confirmTone}>
				{confirmBad ? m.auth_register_passwords_mismatch() : matches ? m.auth_register_passwords_match() : m.auth_s_confirm_hint()}
			</Status>
		</div>
		{#if !paid}
			<label class="af-tick">
				<Checkbox bind:checked={terms} />
				<span><Rich text={m.auth_payment_accept_terms()} tags={{ terms: terms_, privacy }} /></span>
			</label>
		{/if}
		{#if submitError}<FormError>{submitError}</FormError>{/if}
		<AuthPrimary type="submit" disabled={!canCreate}>{paid ? m.common_continue() : m.auth_s_create_account()}</AuthPrimary>
		<p class="af-row">
			{#if paid}{@render freeLink()}
			{:else}<Button variant="link" disabled={!passwordReady} onclick={choosePaid}>{m.auth_register_paid_instead()}</Button>{/if}
		</p>
		<p class="af-fine">
			{paid ? m.auth_register_legal_paid() : m.auth_register_legal_free({ domains: platformDomains.display('conjunction') })}
		</p>
		<AccountSwitch />
	</AuthStep>
{:else if step === 2}
	<PlanStep
		bind:sel
		steps={{ total: totalSteps, current: 2 }}
		busy={submitting}
		onBack={showDetails}
		onNext={() => show(3)}
		links={freeLink}
	>
		<AccountSwitch />
	</PlanStep>
{:else if step === 3}
	<PaymentStep
		{address}
		{sel}
		steps={{ total: totalSteps, current: 3 }}
		{submitting}
		error={submitError}
		onBack={() => show(2)}
		onPay={submitRegistration}
	/>
{:else}
	<AuthStep title={m.auth_register_submitted_title()} lede={submittedLede}>
		{#if planLabel}
			<Note tone="ok"><Rich text={m.auth_register_plan_pending({ plan: planLabel })} tags={{ b: bold }} /></Note>
		{/if}
		<AuthPrimary onclick={() => goto(signInHref)}>{m.auth_sign_in()}</AuthPrimary>
	</AuthStep>
{/if}
