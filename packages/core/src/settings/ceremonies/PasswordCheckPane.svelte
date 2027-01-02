<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Input } from '$core/components/ui/input';
	import { m } from '$paraglide/messages.js';
	import FactorFields from './FactorFields.svelte';
	import type { PasswordCheck } from './password-check.svelte';

	interface Props {
		check: PasswordCheck;
		lede: string;
		onconfirm: (withKey: boolean) => void;
	}

	let { check, lede, onconfirm }: Props = $props();
	const id = $props.id();
</script>

<div class="cer-pane">
	<div class="cer-lede"><p>{lede}</p></div>
	<div class="field">
		<label for={id}>{m.settings_ceremony_password_current()}</label>
		<Input
			{id}
			class="tin"
			type="password"
			bind:value={check.password}
			placeholder={m.settings_ceremony_password_current_placeholder()}
			autocomplete="current-password"
			disabled={check.busy}
			aria-invalid={!!check.error || undefined}
			aria-describedby="{id}-note"
			onkeydown={(e) => {
				if (e.key === 'Enter') onconfirm(false);
			}}
		/>
	</div>
	{#if check.factor.required}
		<FactorFields factor={check.factor} busy={check.busy} keyDisabled={check.password.length === 0} onsubmit={() => onconfirm(false)} onkey={() => onconfirm(true)} />
	{/if}
	<p class="cer-note" data-tone="bad" role="alert" id="{id}-note">
		{#if check.error}<Icon icon="error" size={14} /><span>{check.error}</span>{/if}
	</p>
</div>
