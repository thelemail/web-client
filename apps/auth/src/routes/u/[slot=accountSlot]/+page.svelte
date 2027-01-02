<script lang="ts">
	import { goto } from '$app/navigation';
	import { m } from '$paraglide/messages.js';
	import { auth } from '$core/stores/session.svelte';
	import { EXPORT_TOOL_URL } from '$core/settings/exportTool';
	import SecHead from '$core/settings/SecHead.svelte';
	import SecGroup from '$core/settings/security/SecGroup.svelte';
	import RecoveryCard from '$core/settings/security/RecoveryCard.svelte';
	import OfflineKitCeremony from '$core/settings/ceremonies/OfflineKitCeremony.svelte';
	import { securityActivity } from '$core/settings/security/activity.svelte';
	import SignInCard from '$core/settings/security/SignInCard.svelte';
	import PasskeysCard from '$core/settings/security/PasskeysCard.svelte';
	import PasskeyCeremony from '$core/settings/ceremonies/PasskeyCeremony.svelte';
	import SessionsCard from '$core/settings/security/SessionsCard.svelte';
	import KeysCard from '$core/settings/security/KeysCard.svelte';
	import MasterKeyCeremony from '$core/settings/ceremonies/MasterKeyCeremony.svelte';
	import type { PasskeyInfo } from '$core/api/passkeys';
	import KeysCeremony from '$core/settings/ceremonies/KeysCeremony.svelte';
	import { ensureProductKeys } from '$core/auth/product-keys';
	import { delayed } from '$core/async/delayed.svelte';
	import { unfold } from '$core/auth/form/unfold';
	import { headPublication } from '$core/stores/headPublication.svelte';
	import { accountKeys } from '$core/stores/accountKeys.svelte';
	import SecurityLog from '$core/settings/security/SecurityLog.svelte';
	import PasswordCeremony from '$core/settings/ceremonies/PasswordCeremony.svelte';
	import TwoFactorCeremony from '$core/settings/ceremonies/TwoFactorCeremony.svelte';
	import DeleteCeremony from '$core/settings/ceremonies/DeleteCeremony.svelte';
	import type { CeremonyKind, TwoFaSetupMethod } from '$core/settings/data';
	import Card from '$core/settings/Card.svelte';
	import Row from '$core/settings/Row.svelte';
	import { Button } from '$core/components/ui/button';
	import Icon from '$core/components/Icon.svelte';

	let { data } = $props();

	$effect(() => accountKeys.setAccount(data.accountId));

	const PUBLICATION_NOTICE_MS = 3000;
	let kitVersion = $state(0);
	let passkeyVersion = $state(0);
	const publication = $derived(headPublication.status(data.accountId));
	const kitSource = $derived(`${kitVersion}:${publication !== null}`);
	const publishing = delayed(() => publication !== null, { delay: PUBLICATION_NOTICE_MS, key: () => data.accountId });

	let active = $state<CeremonyKind | null>(null);
	let twoFaMethod = $state<TwoFaSetupMethod | undefined>(undefined);
	let pausedPasskey = $state.raw<PasskeyInfo | undefined>(undefined);
	let replacingKit = $state(false);
	let signingOut = $state(false);

	function launch(kind: CeremonyKind, opts?: { method?: TwoFaSetupMethod; replacing?: boolean; passkey?: PasskeyInfo }) {
		if (kind !== 'offlineKit' && kind !== 'offlineKitFile' && kind !== 'password' && kind !== 'keys' && kind !== 'masterKey' && kind !== 'twofa' && kind !== 'passkey' && kind !== 'delete') return;
		twoFaMethod = opts?.method;
		pausedPasskey = opts?.passkey;
		replacingKit = opts?.replacing ?? false;
		active = kind;
	}

	function close() {
		active = null;
	}

	function closeKit() {
		active = null;
		kitVersion++;
		securityActivity.touch();
	}

	function closePasskey() {
		settle();
		passkeyVersion++;
		securityActivity.touch();
	}

	function closeMasterKey() {
		settle();
		kitVersion++;
		passkeyVersion++;
		securityActivity.touch();
	}

	function settle() {
		active = null;
		void ensureProductKeys(data.accountId).catch((err) => console.warn('product keys: successor head failed', err));
	}

	async function signOut() {
		if (signingOut) return;
		signingOut = true;
		try {
			await auth.logout();
		} finally {
			await goto('/login');
		}
	}
</script>

<svelte:head>
	<title>{m.auth_account_page_title()}</title>
</svelte:head>

<div class="settings-app">
	<div class="settings-body">
		<div class="set-col">
			<header class="set-head">
				<h1>{m.settings_nav_security()}</h1>
				<div class="set-head-actions">
					<Button variant="ghost" href={`/u/${data.slot}/mail`}>{m.auth_signed_in_open_mailbox()}</Button>
					<Button variant="neutral" onclick={signOut} disabled={signingOut}>
						{m.settings_security_sign_out()}
					</Button>
				</div>
			</header>
			<div class="set-scroll">
				<div class="set-content">
					<SecHead desc={m.settings_security_desc()} />

					{#if publishing.visible}
						<div transition:unfold>
							<p class="publishing" role="status">
								{publication === 'delayed' ? m.head_publication_account_delayed() : m.head_publication_account_waiting()}
							</p>
						</div>
					{/if}

					<SecGroup id="sec-access" title={m.settings_security_group_access()}>
						<RecoveryCard accountId={data.accountId} version={kitSource} {launch} />
						<SignInCard {launch} />
						<PasskeysCard accountId={data.accountId} version={passkeyVersion} {launch} />
						<SessionsCard />
					</SecGroup>

					<SecGroup id="sec-encryption" title={m.settings_security_group_encryption()}>
						<KeysCard {launch} version={kitVersion} />
					</SecGroup>

					<Card title={m.settings_account_export_title()}>
						<Row t={m.settings_account_export_row()} d={m.settings_account_export_desc()}>
							<Button
								variant="neutral"
								size="sm"
								href={EXPORT_TOOL_URL}
								target="_blank"
								rel="noreferrer noopener"
							>
								{m.settings_account_export_button()}<Icon icon="external" size={14} />
							</Button>
						</Row>
					</Card>

					<SecGroup id="sec-log" title={m.settings_security_log()}>
						<SecurityLog />
					</SecGroup>

					<Card title={m.settings_account_delete_title()} variant="danger">
						<Row t={m.settings_account_delete_row()} d={m.settings_account_delete_desc()}>
							<Button variant="danger" size="sm" onclick={() => launch('delete')}>
								<Icon icon="trash" size={14} />{m.settings_account_delete_button()}
							</Button>
						</Row>
					</Card>
				</div>
			</div>
		</div>
	</div>
</div>

{#if active === 'offlineKit' || active === 'offlineKitFile'}
	<OfflineKitCeremony accountId={data.accountId} mode={active === 'offlineKit' ? 'create' : 'file'} replacing={replacingKit} onClose={closeKit} />
{:else if active === 'password'}
	<PasswordCeremony onClose={settle} onComplete={settle} />
{:else if active === 'keys'}
	<KeysCeremony onClose={settle} onComplete={settle} />
{:else if active === 'masterKey'}
	<MasterKeyCeremony accountId={data.accountId} onClose={closeMasterKey} />
{:else if active === 'twofa'}
	<TwoFactorCeremony onClose={close} onComplete={close} initialMethod={twoFaMethod} />
{:else if active === 'passkey'}
	<PasskeyCeremony
		accountId={data.accountId}
		paused={pausedPasskey}
		onClose={closePasskey}
		onSecondFactor={() => {
			closePasskey();
			launch('twofa', { method: 'device' });
		}}
	/>
{:else if active === 'delete'}
	<DeleteCeremony onClose={close} onComplete={close} />
{/if}

<style>
	.publishing {
		margin: 0 0 24px;
		font-size: 13px;
		line-height: 1.45;
		color: var(--fg-muted);
		text-wrap: pretty;
	}
	.set-head-actions {
		margin-left: auto;
		display: flex;
		gap: 8px;
	}
</style>
