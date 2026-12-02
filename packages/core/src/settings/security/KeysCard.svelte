<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import { faArrowsRotate, faDownload, faTriangleExclamation } from '@fortawesome/pro-regular-svg-icons';
	import Card from '../Card.svelte';
	import Row from '../Row.svelte';
	import { Badge } from '$core/components/ui/badge';
	import CeremonyRow from '../CeremonyRow.svelte';
	import CopyBtn from '../CopyBtn.svelte';
	import { Button } from '$core/components/ui/button';
	import { accountKeys } from '$core/stores/accountKeys.svelte';
	import { auth } from '$core/stores/session.svelte';
	import { formatFingerprintHex, formatKeyId } from '$core/directory/format';
	import { platform } from '$platform';
	import { turnOnPostQuantum } from '$core/keys/pqActivation';
	import type { PqOutdatedSession } from '$core/api/types';
	import type { CeremonyKind } from '../data';

	interface Props {
		launch: (k: CeremonyKind) => void;
	}

	let { launch }: Props = $props();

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

<Card title={m.settings_security_keys_title()}>
	{#snippet right()}<Badge tone="neutral">{m.settings_security_advanced()}</Badge>{/snippet}
	{#if (accountKeys.verification === 'unverified' || accountKeys.verification === 'unreachable') && auth.accountId}
		{@const accountId = auth.accountId}
		{@const mismatch = accountKeys.verification === 'unverified'}
		<div class="key-unverified" role="alert">
			<Icon icon={faTriangleExclamation} size={16} />
			<div class="key-unverified-body">
				<div class="key-unverified-t">
					{mismatch ? m.settings_security_key_unverified_title() : m.settings_security_key_unchecked_title()}
				</div>
				<p>{mismatch ? m.settings_security_key_unverified() : m.settings_security_key_unchecked()}</p>
				<Button variant="neutral" size="sm" onclick={() => accountKeys.load(accountId)}>{m.common_retry()}</Button>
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
			<div class="pq-state"><Badge tone="success" status>{m.settings_security_pq_profile_pq()}</Badge></div>
		{:else}
			<div class="pq-state"><Badge tone="neutral" status>{m.settings_security_pq_profile_classic()}</Badge></div>
			{#if postQuantum.blocker === 'device_outdated'}
				<div class="key-meta pq-note">{m.settings_security_pq_outdated()}</div>
				<ul class="pq-devices">
					{#each postQuantum.outdated as s (s.id)}
						<li>{appName(s.app)} · <span class="mono">{s.version ?? m.settings_security_pq_version_unknown()}</span></li>
					{/each}
				</ul>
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
				icon={faArrowsRotate}
				title={m.settings_security_rotate_title()}
				desc={m.settings_security_rotate_desc()}
				cta={m.settings_security_rotate_cta()}
				onLaunch={() => launch('keys')}
			/>
		{/if}
	</div>
	{/if}
	<Row t={m.settings_security_export_title()} d={m.settings_security_export_desc()}>
		<Button variant="neutral" size="sm" disabled={!ownKey} onclick={exportPublicKey}>
			<Icon icon={faDownload} size={14} />{m.settings_security_export_key()}
		</Button>
	</Row>
</Card>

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
		padding-left: 18px;
		font-size: 12.5px;
		color: var(--fg);
		line-height: 1.6;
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
		padding: 14px 18px;
		border-bottom: 1px solid var(--border);
		background: var(--danger-100);
		color: var(--danger-700);
		font-size: 13px;
		line-height: 1.5;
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
