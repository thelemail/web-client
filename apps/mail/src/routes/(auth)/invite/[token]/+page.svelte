<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { goto } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import { registrationInit } from '$core/api/auth';
	import { ApiCallError } from '$core/api/types';
	import { previewWorkspaceInvite, registerAndAcceptInvite, type WorkspaceInvitePreview } from '$core/api/workspaces';
	import { keystore } from '$core/keystore/keystore-client';
	import { auth } from '$core/stores/auth.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import JoinFamilyInvite from '$core/auth/JoinFamilyInvite.svelte';
	import { createProofOfWork, withProofOfWork } from '$core/auth/proof-of-work';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import AccountSwitch from '$core/auth/AccountSwitch.svelte';
	import AddressRow from '$core/auth/AddressRow.svelte';
	import PasswordChecks from '$core/auth/form/PasswordChecks.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import TextField from '$core/auth/form/TextField.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import { passwordReqs } from '$core/auth/password-policy';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	const TOTAL_STEPS = 3;

	let invite = $state<WorkspaceInvitePreview | null>(null);
	let previewError = $state<string | null>(null);
	let previewLoading = $state(true);

	let step = $state<0 | 1 | 2>(0);
	let name = $state('');
	let pw = $state('');
	let confirm = $state('');
	let landingSlot = $state<number | null>(null);

	let submitting = $state(false);
	let submitError = $state<string | null>(null);
	let accepted = $state(false);

	const nameReady = $derived(name.trim().length >= 2);

	const proof = createProofOfWork();

	$effect(() => {
		const email = invite?.inviteeEmail;
		if (step === 1 && email) untrack(() => proof.prepare(email));
	});

	$effect(() => () => proof.dispose());

	function inviteNotAcceptable(err: unknown): boolean {
		return err instanceof ApiCallError && err.envelope?.error?.code === 'invite_not_acceptable';
	}

	onMount(async () => {
		try {
			invite = await previewWorkspaceInvite(page.params.token ?? '');
		} catch (err) {
			previewError =
				inviteNotAcceptable(err) || !(err instanceof Error) ? m.auth_invite_no_longer_valid() : err.message;
		} finally {
			previewLoading = false;
		}
	});

	const allMet = $derived(passwordReqs(pw).every((r) => r.met));
	const matches = $derived(confirm.length > 0 && confirm === pw);
	const mismatch = $derived(confirm.length > 0 && confirm !== pw);
	const confirmBad = $derived(mismatch && !pw.startsWith(confirm));
	const passwordReady = $derived(allMet && matches);

	function toPassword() {
		if (nameReady) advance(() => (step = 1));
	}

	async function submitRegistration() {
		if (submitting || !passwordReady || !accepted || !invite) return;
		submitting = true;
		submitError = null;
		let password = pw;
		try {
			const email = invite.inviteeEmail;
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
			password = '';
			const result = await registerAndAcceptInvite(
				{
					token: page.params.token ?? '',
					email,
					fullName: name.trim(),
					registrationId: init.registrationId,
					opaqueRecord: finish.opaqueRecord,
					wrappedMasterKey: finish.wrappedMasterKey,
					masterKeyId: finish.masterKeyId,
					opaqueParamsVersion: finish.opaqueParamsVersion,
					publicKey: finish.publicKey,
					encryptedPrivateKey: finish.encryptedPrivateKey,
					enrollPersistentSession: false
				},
				init.accountId
			);

			const finalize = await keystore.opaqueFinalizeRegister({
				operationId: start.operationId,
				accountId: result.accountId
			});
			if (!finalize.ok) {
				throw new Error(m.auth_invite_vault_failed());
			}
			auth.setSession(result.accessToken, result.expiresInSeconds, result.accountId, result.tokenType);
			await auth.loadProfile(result.accountId);
			await accounts.load();
			const existing = accounts.byId(result.accountId);
			const now = Date.now();
			let newSlot: number;
			if (existing) {
				newSlot = existing.slot;
				await accounts.upsert({ ...existing, email, lastActiveAt: now });
			} else {
				newSlot = accounts.allocateSlot();
				await accounts.upsert({
					accountId: result.accountId,
					slot: newSlot,
					email,
					addedAt: now,
					lastActiveAt: now
				});
			}
			landingSlot = newSlot;
			advance(() => {
				pw = '';
				confirm = '';
				step = 2;
			});
		} catch (err) {
			password = '';
			submitError = inviteNotAcceptable(err)
				? m.auth_invite_unavailable_body()
				: err instanceof Error
					? err.message
					: m.auth_register_failed();
		} finally {
			submitting = false;
		}
	}
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}
{#snippet terms(t: string)}<a href="https://thelemail.com/terms" target="_blank" rel="noopener">{t}</a>{/snippet}
{#snippet privacy(t: string)}<a href="https://thelemail.com/privacy" target="_blank" rel="noopener">{t}</a>{/snippet}

<svelte:head>
	<title>{m.auth_invite_page_title()}</title>
</svelte:head>

{#if previewLoading}
	<AuthStep title={m.auth_invite_verifying_title()} gate="closed" />
{:else if previewError || !invite}
	<AuthStep title={m.auth_invite_unavailable_title()} lede={previewError ?? m.auth_invite_unavailable_body()} gate="closed">
		<AuthPrimary onclick={() => goto('/login')}>{m.auth_invite_go_to_sign_in()}</AuthPrimary>
	</AuthStep>
{:else if invite.kind === 'join'}
	<JoinFamilyInvite {invite} token={page.params.token ?? ''} />
{:else if step === 0}
	<AuthStep
		title={m.auth_invite_setup_title()}
		lede={m.auth_invite_setup_lede()}
		width="wide"
		steps={{ total: TOTAL_STEPS, current: 0 }}
		gate="closed"
		onsubmit={toPassword}
	>
		<Note icon="people">
			{m.auth_invite_invited_you({ inviter: invite.inviterDisplayName || m.auth_family_invite_someone() })}
			<Rich text={m.auth_invite_to_join({ workspace: invite.workspaceName })} tags={{ b: bold }} />
		</Note>
		{#if auth.email}
			<Note>
				<Rich text={m.auth_invite_signed_in_as({ email: auth.email })} tags={{ b: bold }} />
				{m.auth_invite_add_alongside()}
			</Note>
		{/if}
		<div class="field">
			<AddressRow id="invite-email" address={invite.inviteeEmail} />
			<p class="af-fine">{m.auth_invite_email_hint()}</p>
		</div>
		<div class="field">
			<TextField
				id="invite-name"
				bind:value={name}
				label={m.auth_invite_name_label()}
				placeholder={m.auth_invite_name_placeholder()}
				maxlength={64}
				autocomplete="name"
				describedby="invite-name-hint"
				focus
			/>
			<p class="af-fine" id="invite-name-hint">{m.auth_invite_name_hint()}</p>
		</div>
		<AuthPrimary type="submit" disabled={!nameReady}>{m.common_continue()}</AuthPrimary>
		<AccountSwitch />
	</AuthStep>
{:else if step === 1}
	<AuthStep
		title={m.auth_register_password_title()}
		width="wide"
		steps={{ total: TOTAL_STEPS, current: 1 }}
		gate="ajar"
		onsubmit={submitRegistration}
	>
		<AddressRow address={invite.inviteeEmail} />
		<div class="field">
			<PasswordField label={m.common_password()} bind:value={pw} autocomplete="new-password" disabled={submitting} focus />
			<PasswordChecks {pw} />
		</div>
		<div class="field">
			<PasswordField
				label={m.auth_register_confirm_label()}
				bind:value={confirm}
				autocomplete="new-password"
				disabled={submitting}
				invalid={confirmBad}
				describedby="invite-confirm-msg"
			/>
			<Status id="invite-confirm-msg" tone={confirmBad ? 'bad' : matches ? 'ok' : 'hint'}>
				{confirmBad ? m.auth_register_passwords_mismatch() : matches ? m.auth_register_passwords_match() : m.auth_s_confirm_hint()}
			</Status>
		</div>
		<label class="af-tick">
			<Checkbox bind:checked={accepted} required />
			<span><Rich text={m.auth_payment_accept_terms()} tags={{ terms, privacy }} /></span>
		</label>
		{#if submitError}<FormError>{submitError}</FormError>{/if}
		<AuthPrimary type="submit" disabled={!passwordReady || !accepted} busy={submitting} busyLabel={m.auth_invite_setting_up()}>
			{m.auth_invite_create_account()}
		</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={submitting} onclick={() => advance(() => (step = 0))}>{m.common_back()}</Button></p>
	</AuthStep>
{:else}
	<AuthStep
		title={m.auth_invite_done_title()}
		lede={m.auth_invite_done_body({ workspace: invite.workspaceName })}
		width="wide"
		steps={{ total: TOTAL_STEPS, current: 2 }}
	>
		<AddressRow address={invite.inviteeEmail} />
		<AuthPrimary onclick={() => goto(landingSlot !== null ? `/u/${landingSlot}/mail/inbox` : '/login')}>{m.auth_invite_enter()}</AuthPrimary>
	</AuthStep>
{/if}
