<script lang="ts">
	import { Checkbox } from '$core/components/ui/checkbox';
	import { Input } from '$core/components/ui/input';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import Icon from '$core/components/Icon.svelte';
	import {
		faAt,
		faCircleExclamation,
		faGlobe,
		faInbox,
		faTrashCan
	} from '@fortawesome/pro-regular-svg-icons';

	import CeremonyShell from '../CeremonyShell.svelte';
	import { customDomains } from '$core/stores/customDomains.svelte';
	import { addresses } from '$core/stores/addresses.svelte';
	import { aliases } from '$core/stores/aliases.svelte';
	import { workspaceAddresses } from '$core/stores/workspaceAddresses.svelte';
	import { auth } from '$core/stores/auth.svelte';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import type { CustomDomain } from '$core/api/customDomains';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		domain: CustomDomain;
		onClose: () => void;
		onRemoved: (domain: string) => void;
	}

	let { domain, onClose, onRemoved }: Props = $props();

	let confirmText = $state('');
	let ack = $state(false);
	let busy = $state(false);
	let error = $state<string | null>(null);

	const target = $derived(domain.domain);
	const canRemove = $derived(ack && confirmText.trim().toLowerCase() === target && !busy);
	const count = $derived(domain.addressCount);

	async function submit() {
		if (!canRemove) return;
		const ws = workspaces.workspace?.id;
		if (!ws) {
			error = m.settings_domains_no_workspace();
			return;
		}
		busy = true;
		error = null;
		try {
			await customDomains.remove(ws, domain.id);
			void addresses.load();
			void aliases.load(ws);
			void workspaceAddresses.reload();
			void workspaces.load(auth.accountId);
			onRemoved(target);
			onClose();
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			error = err instanceof Error ? err.message : m.settings_domains_remove_failed();
		} finally {
			busy = false;
		}
	}
</script>

<CeremonyShell
	icon={faTrashCan}
	eyebrow={m.settings_domains_remove_eyebrow()}
	title={m.settings_domains_remove_title({ domain: target })}
	tone="danger"
	{onClose}
>
	<div class="cer-pane">
		<div class="cer-lede">
			<p><Rich text={m.settings_domains_remove_lede({ domain: target })} tags={{ b: bold }} /></p>
		</div>
		<ul class="cer-points">
			<li>
				<Icon icon={faInbox} size={16} />
				<span>{m.settings_domains_remove_point_mail()}</span>
			</li>
			<li>
				<Icon icon={faAt} size={16} />
				<span>
					{#if count === 0}
						{m.settings_domains_remove_point_no_addresses()}
					{:else}
						{m.settings_domains_remove_point_addresses({ count })}
					{/if}
				</span>
			</li>
			<li>
				<Icon icon={faAt} size={16} />
				<span>{m.settings_domains_remove_point_shared()}</span>
			</li>
			<li>
				<Icon icon={faGlobe} size={16} />
				<span>{m.settings_domains_remove_point_registrar()}</span>
			</li>
		</ul>

		<label class="cer-ack danger">
			<Checkbox bind:checked={ack} />
			<span>{m.settings_domains_remove_ack()}</span>
		</label>

		<div class="field">
			<label for="rm-domain-confirm"><Rich text={m.settings_domains_remove_type_confirm({ domain: target })} tags={{ mono }} /></label>
			<Input
				id="rm-domain-confirm"
				class="tin mono"
				bind:value={confirmText}
				placeholder={target}
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
			/>
		</div>

		{#if error}
			<div class="field-hint bad"><Icon icon={faCircleExclamation} size={13} />{error}</div>
		{/if}
	</div>

	{#snippet footer()}
		<Button variant="ghost" disabled={busy} onclick={onClose}>
			{m.settings_domains_remove_keep()}
		</Button>
		<Button variant="danger" disabled={!canRemove} onclick={submit}>
			{busy ? m.settings_domains_removing() : m.settings_domains_remove()}
		</Button>
	{/snippet}
</CeremonyShell>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

{#snippet mono(t: string)}<span class="mono">{t}</span>{/snippet}
