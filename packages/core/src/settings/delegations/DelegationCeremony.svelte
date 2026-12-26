<script lang="ts">
	import { Input } from '$core/components/ui/input';
	import { Textarea } from '$core/components/ui/textarea';
	import { formatFingerprintHex } from '$core/directory/format';
	import { platform } from '$platform';
	import Icon from '$core/components/Icon.svelte';
	import {
		faCircleExclamation,
		faCopy,
		faDownload,
		faKey
	} from '@fortawesome/pro-regular-svg-icons';

	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';
	import CeremonyShell from '../CeremonyShell.svelte';
	import { Segmented } from '$core/components/ui/segmented';
	import { Button } from '$core/components/ui/button';
	import { auth } from '$core/stores/auth.svelte';
	import { delegations } from '$core/stores/delegations.svelte';
	import { keystore } from '$core/keystore/keystore-client';
	import type { AccountAddress } from '$core/api/addresses';

	interface Props {
		address: AccountAddress;
		onClose: () => void;
	}

	let { address, onClose }: Props = $props();

	const expiryChoices = $derived([
		{ value: '90', label: m.settings_delegation_expiry_90d() },
		{ value: '365', label: m.settings_delegation_expiry_1y() },
		{ value: '730', label: m.settings_delegation_expiry_2y() }
	]);

	let step = $state(0);
	let label = $state('');
	let expiry = $state('365');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let privateKeyArmored = $state('');
	let fingerprint = $state('');
	let saved = $state(false);
	let copied = $state(false);

	const canCreate = $derived(label.trim().length > 0 && !busy);
	const fileName = $derived(
		`thelemail-signing-key-${address.email.replace(/[^a-z0-9]+/gi, '-')}.asc`
	);

	async function create() {
		if (!canCreate) return;
		const accountId = auth.accountId;
		if (!accountId) {
			error = m.settings_forwarding_sign_in_again();
			return;
		}
		busy = true;
		error = null;
		try {
			const generated = await keystore.createSigningDelegationKey({
				accountId,
				email: address.email,
				label: label.trim(),
				validForDays: Number(expiry)
			});
			if (!generated.ok) {
				error =
					generated.code === 'locked'
						? m.settings_forwarding_err_unlock()
						: m.settings_delegation_generate_failed();
				return;
			}
			await delegations.create(address.id, {
				label: label.trim(),
				publicKeyArmored: generated.publicKeyArmored,
				revokedPublicKeyArmored: generated.revokedPublicKeyArmored
			});
			privateKeyArmored = generated.privateKeyArmored;
			fingerprint = generated.keyFingerprintHex;
			step = 1;
		} catch (err) {
			error = err instanceof Error ? err.message : m.settings_delegation_create_failed();
		} finally {
			busy = false;
		}
	}

	async function copyKey() {
		try {
			await navigator.clipboard.writeText(privateKeyArmored);
			copied = true;
			saved = true;
			setTimeout(() => (copied = false), 1600);
		} catch {
			error = m.settings_forwarding_copy_failed();
		}
	}

	async function downloadKey() {
		const blob = new Blob([privateKeyArmored], { type: 'application/pgp-keys' });
		await platform.saveBlob(blob, fileName);
		saved = true;
	}

	function finish() {
		privateKeyArmored = '';
		onClose();
	}
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

<CeremonyShell
	icon={faKey}
	eyebrow={m.settings_delegation_title()}
	title={step === 0
		? m.settings_delegation_authorize_title({ email: address.email })
		: m.settings_delegation_save_key_title()}
	steps={[m.settings_delegation_step_name(), m.settings_delegation_step_save()]}
	{step}
	onClose={step === 1 ? finish : onClose}
>
	<div class="cer-pane">
		{#if step === 0}
			<div class="cer-lede">
				<p>
					<Rich text={m.settings_delegation_lede({ email: address.email })} tags={{ b: bold }} />
				</p>
			</div>

			<div class="field">
				<label for="delegation-label">{m.settings_delegation_name_label()}</label>
				<Input
					id="delegation-label"
					class="tin"
					bind:value={label}
					maxlength={60}
					placeholder={m.settings_delegation_name_placeholder()}
					autocomplete="off"
					spellcheck="false"
				/>
				<div class="field-hint">{m.settings_delegation_name_hint()}</div>
			</div>

			<div class="field">
				<span class="field-lbl" id="delegation-expiry-lbl">{m.settings_delegation_expiry_label()}</span>
				<Segmented bind:value={expiry} options={expiryChoices} aria-labelledby="delegation-expiry-lbl" />
				<div class="field-hint">{m.settings_delegation_expiry_hint()}</div>
			</div>

			{#if error}
				<div class="field-hint bad"><Icon icon={faCircleExclamation} size={13} />{error}</div>
			{/if}
		{:else}
			<div class="cer-lede">
				<p>{m.settings_delegation_key_once()}</p>
			</div>

			<div class="field">
				<span class="field-lbl">{m.settings_forwarding_fingerprint()}</span>
				<div class="mono fp">{formatFingerprintHex(fingerprint)}</div>
			</div>

			<Textarea
				class="tin mono"
				aria-label={m.settings_key_block_aria()}
				readonly
				rows={8}
				value={privateKeyArmored}
			 />

			<div class="key-actions">
				<Button variant="ghost" onclick={copyKey}>
					<Icon icon={faCopy} size={15} />
					{copied ? m.common_copied() : m.common_copy()}
				</Button>
				<Button variant="ghost" onclick={downloadKey}>
					<Icon icon={faDownload} size={15} />
					{m.settings_forwarding_download()}
				</Button>
			</div>

			{#if error}
				<div class="field-hint bad"><Icon icon={faCircleExclamation} size={13} />{error}</div>
			{/if}
		{/if}
	</div>

	{#snippet footer()}
		{#if step === 0}
			<Button variant="neutral" disabled={busy} onclick={onClose}>{m.common_cancel()}</Button>
			<Button disabled={!canCreate} onclick={create}>
				{busy ? m.settings_delegation_generating() : m.settings_delegation_generate()}
			</Button>
		{:else}
			<Button disabled={!saved} onclick={finish}>
				{saved ? m.common_done() : m.settings_forwarding_save_first()}
			</Button>
		{/if}
	{/snippet}
</CeremonyShell>

<style>
	.fp {
		font-size: 12px;
		color: var(--fg);
		word-break: break-all;
	}


	.key-actions {
		display: flex;
		gap: 8px;
	}
</style>
