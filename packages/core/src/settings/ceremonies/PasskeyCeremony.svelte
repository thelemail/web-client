<script lang="ts">
	import { onDestroy } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { Input } from '$core/components/ui/input';
	import { m } from '$paraglide/messages.js';
	import CeremonyShell from '../CeremonyShell.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import { defaultKeyName, KEY_NAME_MAX_LENGTH } from '../keyName';
	import { PasskeySetup } from '../passkey-setup.svelte';

	interface Props {
		accountId: string;
		paused?: { passkeyId: string; name: string };
		onClose: () => void;
		onSecondFactor: () => void;
	}

	let { accountId, paused, onClose, onSecondFactor }: Props = $props();

	// svelte-ignore state_referenced_locally
	const setup = new PasskeySetup(accountId, paused?.passkeyId);
	// svelte-ignore state_referenced_locally
	let name = $state(paused?.name ?? defaultKeyName('device'));
	const named = $derived(name.trim().length > 0);
	const position = $derived(setup.step === 'done' ? 2 : setup.step === 'evaluate' || setup.step === 'confirm' ? 1 : 0);

	onDestroy(() => void setup.leave());

	function next() {
		if (named) void setup.advance(name.trim());
	}

	function requestClose() {
		if (!setup.busy) onClose();
	}
</script>

<svelte:window onpagehide={() => void setup.leave()} />

<CeremonyShell
	icon="passkey"
	eyebrow={m.settings_passkeys_title()}
	title={paused ? m.settings_passkeys_resume() : m.settings_passkeys_add()}
	steps={setup.step === 'unfit' ? undefined : [paused ? m.settings_passkeys_resume() : m.settings_passkey_step_name(), m.settings_passkey_step_confirm(), m.common_done()]}
	step={position}
	onClose={requestClose}
>
	{#if setup.step === 'create' && paused}
		<div class="cer-pane">
			<div class="cer-lede"><p>{m.settings_passkey_resume_lede({ name: paused.name })}</p></div>
			{@render problem()}
		</div>
	{:else if setup.step === 'create'}
		<div class="cer-pane">
			<div class="cer-lede"><p>{m.settings_passkey_lede()}</p></div>
			<div class="field">
				<label for="passkey-name">{m.settings_ceremony_twofa_key_name_label()}</label>
				<Input
					id="passkey-name"
					class="tin"
					bind:value={name}
					maxlength={KEY_NAME_MAX_LENGTH}
					autocomplete="off"
					disabled={setup.busy}
					aria-describedby="passkey-name-hint"
					onkeydown={(e) => {
						if (e.key === 'Enter') next();
					}}
				/>
				<div class={['field-hint', !named && 'bad']} id="passkey-name-hint">
					{#if !named}<Icon icon="error" size={13} />{/if}{named ? m.settings_passkey_name_hint() : m.settings_passkey_name_required()}
				</div>
			</div>
			<ul class="cer-points">
				<li><Icon icon="sync" size={16} /><span>{m.settings_passkey_point_synced()}</span></li>
				<li><Icon icon="support" size={16} /><span>{m.settings_passkey_point_kit()}</span></li>
			</ul>
			{@render problem()}
		</div>
	{:else if setup.step === 'evaluate' || setup.step === 'confirm'}
		<div class="cer-pane center">
			<div class="webauthn"><Icon icon="passkey" size={40} /></div>
			<div class="cer-instruct center">
				{setup.step === 'evaluate' ? m.settings_passkey_evaluate() : m.settings_passkey_confirm()}
			</div>
			{@render problem()}
		</div>
	{:else if setup.step === 'unfit'}
		<DoneScreen icon="warning" tone="warning" title={m.settings_passkey_unfit_title()} desc={m.settings_passkey_unfit_desc()} />
	{:else}
		<DoneScreen icon="check" title={paused ? m.settings_passkey_resume_done() : m.settings_passkey_done_title()} desc={m.settings_passkey_done_desc({ name: name.trim() })} />
	{/if}

	{#snippet footer()}
		{#if setup.step === 'done'}
			<Button variant="primary" onclick={onClose}>{m.common_done()}</Button>
		{:else if setup.step === 'unfit'}
			<Button variant="neutral" onclick={onClose}>{m.common_close()}</Button>
			<Button variant="primary" onclick={onSecondFactor}>{m.settings_passkey_unfit_factor()}</Button>
		{:else}
			<Button variant="neutral" disabled={setup.busy} onclick={onClose}>{m.common_cancel()}</Button>
			<Button variant="primary" disabled={!named} busy={setup.busy} busyLabel={m.auth_passkey_waiting()} onclick={next}>
				{setup.step === 'create' && !paused ? m.settings_passkey_create() : m.auth_passkey_use()}
			</Button>
		{/if}
	{/snippet}
</CeremonyShell>

{#snippet problem()}
	<p class="cer-note" data-tone="bad" role="alert">
		{#if setup.error}<Icon icon="error" size={14} /><span>{setup.error}</span>{/if}
	</p>
{/snippet}
