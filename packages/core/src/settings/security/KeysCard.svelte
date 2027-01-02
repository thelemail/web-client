<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import Card from '../Card.svelte';
	import Row from '../Row.svelte';
	import { Badge } from '$core/components/ui/badge';
	import CeremonyRow from '../CeremonyRow.svelte';
	import CopyBtn from '../CopyBtn.svelte';
	import { Button } from '$core/components/ui/button';
	import { getMasterKeyReplacement } from '$core/api/credentialMigrations';
	import { isAuthOrigin } from '$core/products';
	import { accountKeys } from '$core/stores/accountKeys.svelte';
	import { auth } from '$core/stores/session.svelte';
	import { formatFingerprintHex, formatKeyId } from '$core/directory/format';
	import { platform } from '$platform';
	import { turnOnPostQuantum } from '$core/keys/pqActivation';
	import type { PqOutdatedSession, SessionInfo } from '$core/api/types';
	import { listSessions, revokeSession } from '$core/api/auth';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { timeSince } from '$core/i18n/relative';
	import ConfirmDialog from '$core/mail/ConfirmDialog.svelte';
	import { outdatedDevices, type OutdatedDevice } from './outdatedDevices';
	import { securityActivity } from './activity.svelte';
	import { securityActionError } from './errors';
	import { policyMonitor } from '$core/policy/status.svelte';
	import type { CeremonyKind } from '../data';

	interface Props {
		launch: (k: CeremonyKind) => void;
		version?: number;
	}

	let { launch, version = 0 }: Props = $props();

	let replaceable = $state(false);

	$effect(() => {
		void version;
		const accountId = auth.accountId;
		if (!accountId || !isAuthOrigin) return;
		let current = true;
		getMasterKeyReplacement(accountId)
			.then(({ available }) => {
				if (current) replaceable = available;
			})
			.catch((err) => console.warn('master key: availability unknown', err));
		return () => {
			current = false;
			replaceable = false;
		};
	});

	let checking = $state(false);

	async function checkPolicy() {
		checking = true;
		try {
			await policyMonitor.refresh();
		} catch (e) {
			console.warn('crypto policy unavailable', e);
		} finally {
			checking = false;
		}
	}

	const ownKey = $derived(accountKeys.current);
	const earlierKeys = $derived(accountKeys.history);

	$effect(() => {
		if (auth.accountId) void accountKeys.ready(auth.accountId);
	});

	const mailOnly = $derived(auth.mailOnlyFor(auth.accountId));
	const rotationBlocker = $derived(
		accountKeys.authScheme === 'srp_v1'
			? 'sign_in_upgrade_required'
			: auth.accountId
				? auth.keyRotationBlockerFor(auth.accountId)
				: null
	);

	const postQuantum = $derived(auth.accountId ? auth.postQuantumFor(auth.accountId) : null);
	let turningOn = $state(false);
	let turnOnFailed = $state(false);

	function appName(app: PqOutdatedSession['app']): string {
		switch (app) {
			case 'web':
				return m.settings_security_pq_app_web();
			case 'desktop':
				return m.settings_security_pq_app_desktop();
			case 'ios':
				return m.settings_security_pq_app_ios();
			case 'android':
				return m.settings_security_pq_app_android();
			default:
				return m.settings_security_pq_app_mobile();
		}
	}

	let sessions = $state<SessionInfo[] | null>(null);
	let sessionSeq = 0;
	let signingOut = $state<OutdatedDevice | null>(null);
	let signOutBusy = $state(false);
	let signOutError = $state<string | null>(null);

	const outdatedKey = $derived(
		postQuantum?.blocker === 'device_outdated' ? postQuantum.outdated.map((s) => s.id).join(',') : ''
	);
	const devices = $derived(outdatedDevices(postQuantum?.outdated ?? [], sessions));

	async function loadOutdatedSessions() {
		const mine = ++sessionSeq;
		try {
			const res = await listSessions();
			if (mine === sessionSeq) sessions = res.sessions;
		} catch {
			if (mine === sessionSeq) sessions = null;
		}
	}

	$effect(() => {
		if (!outdatedKey || !auth.accountId) return;
		void loadOutdatedSessions();
	});

	async function signOutDevice(accountId: string, device: OutdatedDevice) {
		signOutBusy = true;
		signOutError = null;
		try {
			await revokeSession(device.id);
			securityActivity.touch();
			signingOut = null;
			await auth.loadProfile(accountId);
		} catch (err) {
			if (isReauthenticationRequired(err)) signingOut = null;
			else signOutError = securityActionError(err, m.settings_security_pq_sign_out_failed);
		} finally {
			signOutBusy = false;
		}
	}

	async function turnOn(accountId: string) {
		turningOn = true;
		turnOnFailed = false;
		try {
			const outcome = await turnOnPostQuantum(accountId);
			turnOnFailed = outcome === 'failed' || outcome === 'unavailable_here';
		} finally {
			turningOn = false;
		}
	}

	async function exportPublicKey() {
		if (!ownKey) return;
		const blob = new Blob([ownKey.publicKeyArmored], { type: 'application/pgp-keys' });
		await platform.saveBlob(blob, `${auth.email ?? 'thelemail'}.asc`);
	}
</script>

<Card id="keys" title={m.settings_security_keys_title()}>
	{#snippet right()}<Badge tone="neutral">{m.settings_security_advanced()}</Badge>{/snippet}
	{#if (accountKeys.verification === 'unverified' || accountKeys.verification === 'unreachable') && auth.accountId}
		{@const accountId = auth.accountId}
		{@const mismatch = accountKeys.verification === 'unverified'}
		<div class="key-unverified" role="alert">
			<Icon icon="warning" size={16} />
			<div class="key-unverified-body">
				<div class="key-unverified-t">
					{mismatch ? m.settings_security_key_unverified_title() : m.settings_security_key_unchecked_title()}
				</div>
				<p>{mismatch ? m.settings_security_key_unverified() : m.settings_security_key_unchecked()}</p>
				<Button variant="neutral" size="sm" onclick={() => accountKeys.load(accountId)}>{m.common_retry()}</Button>
			</div>
		</div>
	{/if}
	{#if policyMonitor.keyChangesPaused}
		<div class="key-unverified paused" role="status">
			<Icon icon="timer" size={16} />
			<div class="key-unverified-body">
				<p>{m.crypto_key_changes_paused()}</p>
				<Button variant="neutral" size="sm" busy={checking} busyLabel={m.common_retry()} onclick={checkPolicy}>{m.common_retry()}</Button>
			</div>
		</div>
	{/if}
	<Row
		col
		t={m.settings_security_fingerprint()}
		d={m.settings_security_fingerprint_desc()}
	>
		{#if ownKey}
			<div class="codeblock">
				<span class="v">{formatFingerprintHex(ownKey.fingerprintHex)}</span>
				<CopyBtn text={ownKey.fingerprintHex} small />
			</div>
			<div class="key-meta">
				{m.settings_security_key_version({ version: String(ownKey.keyVersion) })}
			</div>
			{#if earlierKeys.length}
				<div class="key-meta">
					{m.settings_security_earlier_keys()}
					{#each earlierKeys as k (k.fingerprintHex)}
						<span class="key-earlier">v{k.keyVersion} · {formatKeyId(k.fingerprintHex)}</span>
					{/each}
				</div>
			{/if}
		{:else if auth.vaultUnlocked && !accountKeys.error}
			<div class="key-meta" aria-busy="true">{m.common_loading()}</div>
		{:else if !auth.vaultUnlocked}
			<div class="key-meta">{m.settings_security_fingerprint_locked()}</div>
		{/if}
		{#if accountKeys.error && auth.accountId}
			{@const accountId = auth.accountId}
			<div class="key-meta key-warn">
				<span>{m.settings_security_keys_incomplete()}</span>
				<Button variant="ghost" size="sm" onclick={() => accountKeys.load(accountId)}>{m.common_retry()}</Button>
			</div>
		{/if}
	</Row>
	<Row col t={m.settings_security_pq_title()} d={m.settings_security_pq_password_caveat()}>
		{#if !postQuantum}
			<div class="key-meta" aria-busy="true">{m.common_loading()}</div>
		{:else if postQuantum.writeProfile === 'mail-pq-v1'}
			{#if accountKeys.pqConfirmed}
				<div class="pq-state"><Badge tone="success" status>{m.settings_security_pq_profile_pq()}</Badge></div>
			{:else if accountKeys.verification === 'unknown' && auth.vaultUnlocked && !accountKeys.error}
				<div class="key-meta" aria-busy="true">{m.common_loading()}</div>
			{:else}
				<div class="pq-state"><Badge tone="warning" status>{m.settings_security_pq_profile_unconfirmed()}</Badge></div>
				<div class="key-meta pq-note">{m.settings_security_pq_unconfirmed()}</div>
			{/if}
		{:else}
			<div class="pq-state"><Badge tone="neutral" status>{m.settings_security_pq_profile_classic()}</Badge></div>
			{#if postQuantum.blocker === 'device_outdated'}
				<div class="key-meta pq-note">{m.settings_security_pq_outdated()}</div>
				{#if devices.others.length}
					<ul class="pq-devices">
						{#each devices.others as d (d.id)}
							<li>
								<span class="pq-dev-info">
									<span>{appName(d.app)} · <span class="mono">{d.version ?? m.settings_security_pq_version_unknown()}</span></span>
									{#if d.lastUsedAt}
										<span class="pq-dev-meta">{m.settings_security_session_last_active({ when: timeSince(d.lastUsedAt) })}</span>
									{/if}
								</span>
								<Button
									variant="ghost"
									size="sm"
									onclick={() => {
										signOutError = null;
										signingOut = d;
									}}>{m.settings_security_sign_out()}</Button
								>
							</li>
						{/each}
					</ul>
				{/if}
				{#if devices.thisDevice}
					<div class="key-meta pq-note">{m.settings_security_pq_outdated_this_device()}</div>
				{/if}
			{:else if postQuantum.blocker === 'rollout_stopped'}
				<div class="key-meta pq-note">{m.settings_security_pq_paused()}</div>
			{:else if postQuantum.blocker}
				<div class="key-meta pq-note">{m.settings_security_pq_unavailable()}</div>
			{:else if mailOnly}
				<div class="key-meta pq-note">{m.settings_security_pq_turn_on_elsewhere()}</div>
			{:else if auth.accountId}
				{@const accountId = auth.accountId}
				<div class="key-meta pq-note">{m.settings_security_pq_ready()}</div>
				<div class="pq-action">
					<Button
						variant="tonal"
						size="sm"
						busy={turningOn}
						busyLabel={m.settings_security_pq_turning_on()}
						onclick={() => turnOn(accountId)}
					>
						{m.settings_security_pq_turn_on()}
					</Button>
				</div>
				{#if turnOnFailed}
					<div class="key-meta key-warn" role="alert">{m.settings_security_pq_failed()}</div>
				{/if}
			{/if}
		{/if}
	</Row>
	{#if accountKeys.pqKey}
		{@const pq = accountKeys.pqKey}
		<Row col t={m.settings_security_pq_fingerprint()} d={m.settings_security_pq_fingerprint_desc()}>
			<div class="codeblock">
				<span class="v">{formatFingerprintHex(pq.fingerprintHex)}</span>
				<CopyBtn text={pq.fingerprintHex} small />
			</div>
			<div class="key-meta">
				{m.settings_security_key_version({ version: String(pq.keyVersion) })}
			</div>
		</Row>
	{/if}
	{#if !mailOnly}
	<div class="cer-rows tight">
		{#if rotationBlocker}
			<div class="setrow">
				<div class="info">
					<div class="t">{m.settings_security_rotate_title()}</div>
					<div class="d">
						{rotationBlocker === 'recovery_upgrade_required'
							? m.settings_security_rotate_blocked_recovery()
							: m.settings_security_rotate_blocked_sign_in()}
					</div>
				</div>
			</div>
		{:else}
			<CeremonyRow
				icon="sync"
				title={m.settings_security_rotate_title()}
				desc={m.settings_security_rotate_desc()}
				cta={m.settings_security_rotate_cta()}
				onLaunch={() => launch('keys')}
			/>
		{/if}
		{#if replaceable}
			<CeremonyRow
				icon="skeleton-key"
				title={m.settings_master_key_title()}
				desc={m.settings_master_key_desc()}
				cta={m.settings_master_key_cta()}
				onLaunch={() => launch('masterKey')}
			/>
		{/if}
	</div>
	{/if}
	<Row t={m.settings_security_export_title()} d={m.settings_security_export_desc()}>
		<Button variant="neutral" size="sm" disabled={!ownKey} onclick={exportPublicKey}>
			<Icon icon="download" size={14} />{m.settings_security_export_key()}
		</Button>
	</Row>
</Card>

{#snippet signOutBody()}<p class="dialog-p">{m.settings_security_pq_sign_out_desc({ app: signingOut ? appName(signingOut.app) : '' })}</p>{/snippet}

{#if signingOut && auth.accountId}
	{@const accountId = auth.accountId}
	{@const device = signingOut}
	<ConfirmDialog
		icon="sign-out"
		tone="danger"
		title={m.settings_security_pq_sign_out_title()}
		body={signOutBody}
		confirmLabel={m.settings_security_sign_out()}
		busy={signOutBusy}
		error={signOutError}
		onConfirm={() => void signOutDevice(accountId, device)}
		onClose={() => {
			if (!signOutBusy) signingOut = null;
		}}
	/>
{/if}

<style>
	.key-meta {
		margin-top: 6px;
		font-size: 12.5px;
		color: var(--fg-muted);
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
	}

	.pq-state {
		display: flex;
	}

	.pq-note {
		display: block;
		line-height: 1.5;
	}

	.pq-devices {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
		font-size: 12.5px;
		color: var(--fg);
		line-height: 1.6;
	}

	.pq-devices li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px 0;
	}

	.pq-dev-info {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.pq-dev-meta {
		color: var(--fg-muted);
		font-size: 12px;
	}

	.pq-action {
		margin-top: 10px;
	}

	.key-earlier {
		font-family: var(--font-mono);
		color: var(--fg);
	}

	.key-warn {
		align-items: center;
		color: var(--warning-700);
	}

	.key-unverified {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		margin: 12px 0;
		padding: 14px 16px;
		border-radius: var(--radius-control);
		corner-shape: var(--corner-control);
		background: var(--danger-100);
		color: var(--danger-700);
		font-size: 13px;
		line-height: 1.5;
	}

	.key-unverified.paused {
		background: var(--warning-100);
		color: var(--warning-700);
	}

	.key-unverified :global(svg) {
		flex: 0 0 auto;
		margin-top: 2px;
	}

	.key-unverified-body {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
	}

	.key-unverified-t {
		font-weight: 600;
	}

	.key-unverified p {
		margin: 0;
	}
</style>
