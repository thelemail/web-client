<script lang="ts">
	import { Input } from '$core/components/ui/input';
	import Icon from '$core/components/Icon.svelte';
	import { faArrowRight, faCircleExclamation, faUsers } from '@fortawesome/pro-regular-svg-icons';
	import CeremonyShell from '../CeremonyShell.svelte';
	import type { CeremonyKind } from '../data';
	import { auth } from '$core/stores/auth.svelte';
	import { billing } from '$core/stores/billing.svelte';
	import { workspaces } from '$core/stores/workspaces.svelte';
	import { Button } from '$core/components/ui/button';
	import { formatBytes } from '$core/lifecycle/downgrade';
	import { m } from '$paraglide/messages.js';
	import { workspaceErrorText } from '../member-errors';

	interface Props {
		onClose: () => void;
		onComplete: (k: CeremonyKind) => void;
	}

	let { onClose, onComplete }: Props = $props();

	function suggestedName(): string {
		const first = (auth.fullName ?? '').trim().split(/\s+/)[0];
		return first
			? m.settings_ceremony_family_start_default_name({ first })
			: m.settings_ceremony_family_start_default_name_fallback();
	}

	const freeFamily = $derived(billing.planFor('free_family'));

	$effect(() => {
		void billing.ensureCatalog();
	});

	let name = $state(suggestedName());
	let busy = $state(false);
	let error = $state<string | null>(null);

	const ready = $derived(name.trim().length > 0 && name.trim().length <= 120 && !busy);

	async function submit() {
		if (!ready) return;
		busy = true;
		error = null;
		try {
			await workspaces.changeType({ type: 'family', name: name.trim() });
			await billing.refresh();
			if (auth.accountId) await workspaces.load(auth.accountId);
			onComplete('family');
			onClose();
		} catch (err) {
			error = workspaceErrorText(err, m.settings_ceremony_family_start_error);
		} finally {
			busy = false;
		}
	}
</script>

<CeremonyShell
	icon={faUsers}
	eyebrow={m.settings_ceremony_family_eyebrow()}
	title={m.settings_ceremony_family_start_title()}
	{onClose}
>
	<div class="cer-pane">
		{#if freeFamily?.maxSeats}
			<div class="cer-lede">
				<p>{m.settings_ceremony_family_start_lede({ seats: freeFamily.maxSeats })}</p>
			</div>
		{/if}

		<div class="field">
			<label for="fam-start-name">{m.settings_ceremony_family_start_name_label()}</label>
			<Input
				id="fam-start-name"
				class="tin"
				bind:value={name}
				maxlength={120}
				autocomplete="off"
			/>
			<div class="field-hint">{m.settings_ceremony_family_start_name_hint()}</div>
		</div>

		{#if error}
			<div class="field-hint bad" role="alert"><Icon icon={faCircleExclamation} size={13} />{error}</div>
		{/if}

		{#if freeFamily?.maxSeats}
			<div class="seat-callout ok">
				<Icon icon={faUsers} size={17} />
				<div>
					<b>{m.settings_ceremony_family_start_callout_title({
						seats: freeFamily.maxSeats,
						storage: formatBytes(freeFamily.storageBytesPerMailbox)
					})}</b>
					{m.settings_ceremony_family_start_callout_body()}
				</div>
			</div>
		{/if}
	</div>

	{#snippet footer()}
		<Button variant="neutral" onclick={onClose} disabled={busy}>{m.common_cancel()}</Button>
		<Button variant="primary" disabled={!ready} onclick={submit}>
			{busy
				? m.settings_ceremony_family_start_creating()
				: m.settings_ceremony_family_start_submit()}<Icon icon={faArrowRight} size={15} />
		</Button>
	{/snippet}
</CeremonyShell>
