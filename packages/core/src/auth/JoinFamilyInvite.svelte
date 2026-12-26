<script lang="ts">
	import { goto } from '$app/navigation';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import Icon from '$core/components/Icon.svelte';
	import { advance } from '$core/auth/advance';
	import { acceptFamilyInvite, type WorkspaceInvitePreview } from '$core/api/workspaces';
	import { acceptInviteError } from '$core/settings/family-invite-errors';
	import { accounts } from '$core/stores/accounts.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { reloadWorkspaceData } from '$core/stores/accountData';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		invite: WorkspaceInvitePreview;
		token: string;
	}

	let { invite, token }: Props = $props();

	let joining = $state(false);
	let joinError = $state<string | null>(null);
	let joined = $state(false);

	const inviteeEmail = $derived(invite.inviteeEmail.toLowerCase());
	const localRecord = $derived(
		accounts.list.find((r) => r.email.toLowerCase() === inviteeEmail) ?? null
	);
	const signedInAsInvitee = $derived(
		!!localRecord && auth.accountId === localRecord.accountId && !!auth.email
	);
	const landingSlot = $derived(localRecord?.slot ?? 0);
	const inviter = $derived(invite.inviterDisplayName?.trim() || m.auth_family_invite_someone());
	const redirect = $derived(`/invite/${token}`);

	const signIn = $derived.by(() => {
		const back = `redirect=${encodeURIComponent(redirect)}`;
		if (localRecord) return { href: `/login?slot=${localRecord.slot}&${back}`, label: m.auth_family_invite_unlock({ email: invite.inviteeEmail }) };
		if (accounts.list.length > 0) return { href: `/login?addAccount=1&${back}`, label: m.auth_family_invite_add({ email: invite.inviteeEmail }) };
		return { href: `/login?${back}`, label: m.auth_family_invite_sign_in() };
	});
	const termsOfJoining = $derived([
		m.auth_family_invite_term_keep({ email: invite.inviteeEmail }),
		m.auth_family_invite_term_calendar(),
		m.auth_family_invite_term_free(),
		m.auth_family_invite_term_privacy({ inviter }),
		m.auth_family_invite_term_dissolve()
	]);

	async function join() {
		if (joining) return;
		joining = true;
		joinError = null;
		try {
			await acceptFamilyInvite(token);
			if (auth.accountId) await reloadWorkspaceData(auth.accountId);
			advance(() => (joined = true));
		} catch (err) {
			joinError = acceptInviteError(err, inviter);
		} finally {
			joining = false;
		}
	}
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}
{#snippet invitation()}
	<Note icon="people">
		{m.auth_invite_invited_you({ inviter })}
		<Rich text={m.auth_invite_to_join({ workspace: invite.workspaceName })} tags={{ b: bold }} />
	</Note>
{/snippet}

{#if joined}
	<AuthStep title={m.auth_family_invite_joined_title({ workspace: invite.workspaceName })} lede={m.auth_family_invite_joined_body()} width="wide">
		<AuthPrimary onclick={() => goto(`/u/${landingSlot}/mail/inbox`)}>{m.auth_family_invite_open()}</AuthPrimary>
	</AuthStep>
{:else if !signedInAsInvitee}
	<AuthStep
		title={m.auth_family_invite_wrong_account_title({ email: invite.inviteeEmail })}
		lede={auth.email
			? m.auth_family_invite_switch_account({ current: auth.email, email: invite.inviteeEmail })
			: m.auth_family_invite_sign_in_to_accept()}
		width="wide"
		gate="closed"
	>
		{@render invitation()}
		<AuthPrimary onclick={() => goto(signIn.href)}>{signIn.label}</AuthPrimary>
	</AuthStep>
{:else}
	<AuthStep
		title={m.auth_family_invite_join_title({ workspace: invite.workspaceName })}
		lede={m.auth_family_invite_join_lede({ workspace: invite.workspaceName })}
		width="wide"
		gate="half"
	>
		{@render invitation()}
		<ul class="af-terms">
			{#each termsOfJoining as term (term)}<li><Icon icon="check" size={16} /><span>{term}</span></li>{/each}
		</ul>
		{#if joinError}<FormError>{joinError}</FormError>{/if}
		<AuthPrimary busy={joining} busyLabel={m.auth_family_invite_joining()} onclick={join}>
			{m.auth_family_invite_join({ workspace: invite.workspaceName })}
		</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={joining} onclick={() => goto(`/u/${landingSlot}/mail/inbox`)}>{m.auth_family_invite_not_now()}</Button></p>
	</AuthStep>
{/if}
