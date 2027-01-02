<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import LoadState from '$core/components/LoadState.svelte';
	import { Badge } from '$core/components/ui/badge';
	import { Button } from '$core/components/ui/button';
	import ConfirmDialog from '$core/mail/ConfirmDialog.svelte';
	import { Latest } from '$core/async/latest';
	import { listPasskeys, removePausedPasskey, type PasskeyInfo, type PasskeyList } from '$core/api/passkeys';
	import { removePasskey } from '$core/auth/passkey-enrolment';
	import { accountHeadMessage } from '$core/auth/account-head-message';
	import { resumeCredentialMigration } from '$core/auth/credential-migration';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { webauthnSupported } from '$core/auth/webauthn';
	import { m } from '$paraglide/messages.js';
	import Card from '../Card.svelte';
	import type { CeremonyKind } from '../data';
	import { securityActionError } from './errors';
	import { fmtDate } from './format';
	import { securityActivity } from './activity.svelte';

	interface Props {
		accountId: string;
		version: number;
		launch: (k: CeremonyKind, opts?: { passkey?: PasskeyInfo }) => void;
	}

	let { accountId, version, launch }: Props = $props();

	const MAX_PASSKEYS = 10;

	let list = $state.raw<PasskeyList | null>(null);
	let loading = $state(false);
	let failed = $state(false);
	let removing = $state.raw<PasskeyInfo | null>(null);
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);
	const loads = new Latest();
	const full = $derived((list?.passkeys.length ?? 0) >= MAX_PASSKEYS);

	async function load(id: string) {
		const token = loads.begin();
		loading = true;
		try {
			const next = await listPasskeys(id);
			if (!loads.isCurrent(token)) return;
			list = next;
			failed = false;
		} catch (err) {
			if (!loads.isCurrent(token)) return;
			console.warn('passkeys: list failed', err);
			failed = true;
		} finally {
			if (loads.isCurrent(token)) loading = false;
		}
	}

	let shownFor: string | null = null;
	$effect(() => {
		void version;
		if (shownFor !== accountId) list = null;
		shownFor = accountId;
		void load(accountId);
		return () => loads.invalidate();
	});

	async function remove() {
		const target = removing;
		if (!target || removeBusy) return;
		removeBusy = true;
		removeError = null;
		try {
			await resumeCredentialMigration(accountId);
			await (target.paused ? removePausedPasskey : removePasskey)(accountId, target.passkeyId);
			removing = null;
			securityActivity.touch();
			await load(accountId);
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			console.warn('passkeys: removal failed', err);
			removeError = accountHeadMessage(err) ?? securityActionError(err, m.settings_passkeys_remove_failed);
			void load(accountId);
		} finally {
			removeBusy = false;
		}
	}

	function meta(p: PasskeyInfo): string {
		if (p.paused) return m.settings_passkeys_paused_desc();
		const parts = [m.settings_security_key_added({ date: fmtDate(p.createdAt) })];
		if (p.lastUsedAt) parts.push(m.settings_security_key_last_used({ date: fmtDate(p.lastUsedAt) }));
		if (p.synced) parts.push(m.settings_security_key_synced());
		return parts.join(' · ');
	}
</script>

{#if failed || (list && (list.available || list.passkeys.length > 0))}
	<Card title={m.settings_passkeys_title()}>
		{#if failed}
			<LoadState kind="error" label={m.settings_passkeys_load_failed()} retrying={loading} onRetry={() => void load(accountId)} />
		{/if}
		{#if list}
			{#each list.passkeys as passkey (passkey.passkeyId)}
				<div class="tfa-row">
					<span class="tfa-ic"><Icon icon="passkey" size={18} /></span>
					<div class="tfa-info">
						<div class="tfa-t">
							{passkey.name}
							{#if passkey.paused}<Badge tone="warning" status>{m.settings_passkeys_paused()}</Badge>{/if}
						</div>
						<div class="tfa-d">{meta(passkey)}</div>
					</div>
					<div class="tfa-act">
						{#if passkey.paused && list.available && webauthnSupported()}
							<Button
								variant="tonal"
								size="sm"
								aria-label={`${m.settings_passkeys_resume()}: ${passkey.name}`}
								onclick={() => launch('passkey', { passkey })}
							>
								{m.settings_passkeys_resume()}
							</Button>
						{/if}
						<Button
							variant="ghost"
							size="sm"
							aria-label={`${m.common_remove()}: ${passkey.name}`}
							onclick={() => {
								removeError = null;
								removing = passkey;
							}}
						>
							{m.common_remove()}
						</Button>
					</div>
				</div>
			{/each}
			{#if list.available && webauthnSupported()}
				<div class="tfa-row off">
					<span class="tfa-ic"><Icon icon="passkey" size={18} /></span>
					<div class="tfa-info">
						<div class="tfa-t">{m.settings_passkeys_add_title()}</div>
						<div class="tfa-d">{full ? m.settings_passkeys_full({ count: MAX_PASSKEYS }) : m.settings_passkeys_desc()}</div>
					</div>
					<div class="tfa-act">
						<Button variant="tonal" size="sm" disabled={full} onclick={() => launch('passkey')}>
							<Icon icon="add" size={14} />{m.settings_passkeys_add()}
						</Button>
					</div>
				</div>
			{/if}
		{/if}
	</Card>
{/if}

{#snippet removeBody()}
	<p class="dialog-p">{m.settings_passkeys_remove_desc()}</p>
{/snippet}

{#if removing}
	<ConfirmDialog
		icon="passkey"
		tone="danger"
		title={m.settings_passkeys_remove_title({ name: removing.name })}
		body={removeBody}
		confirmLabel={m.settings_passkeys_remove_confirm()}
		busy={removeBusy}
		error={removeError}
		onConfirm={() => void remove()}
		onClose={() => {
			if (!removeBusy) removing = null;
		}}
	/>
{/if}
