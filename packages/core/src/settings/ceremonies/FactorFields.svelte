<script lang="ts">
	import { BACKUP_CODE_MAX_LENGTH, BACKUP_CODE_PLACEHOLDER } from '$core/auth/backup-codes';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { Input } from '$core/components/ui/input';
	import { m } from '$paraglide/messages.js';
	import type { SecondFactor } from './password-check.svelte';

	interface Props {
		factor: SecondFactor;
		busy: boolean;
		keyDisabled?: boolean;
		onsubmit: () => void;
		onkey: () => void;
	}

	let { factor, busy, keyDisabled = false, onsubmit, onkey }: Props = $props();
	const id = $props.id();

	function type(value: string) {
		factor.code = factor.mode === 'totp' ? value.replace(/\D/g, '') : value.toUpperCase();
	}

	function swap() {
		factor.mode = factor.mode === 'totp' ? 'backup' : 'totp';
		factor.code = '';
	}
</script>

{#if factor.totp || factor.backup}
	<div class="field">
		<label for={id}>
			{factor.mode === 'totp' ? m.settings_ceremony_password_authenticator_code() : m.settings_ceremony_password_backup_code()}
		</label>
		<Input
			{id}
			class={['tin mono', factor.mode === 'totp' ? 'otp' : 'bcode']}
			maxlength={factor.mode === 'totp' ? 6 : BACKUP_CODE_MAX_LENGTH}
			inputmode={factor.mode === 'totp' ? 'numeric' : 'text'}
			autocomplete={factor.mode === 'totp' ? 'one-time-code' : 'off'}
			spellcheck={false}
			disabled={busy}
			value={factor.code}
			oninput={(e) => type(e.currentTarget.value)}
			onkeydown={(e) => {
				if (e.key === 'Enter') onsubmit();
			}}
			placeholder={factor.mode === 'totp' ? '000000' : BACKUP_CODE_PLACEHOLDER}
		/>
	</div>
{/if}
{#if factor.totp && factor.backup}
	<Button variant="link" disabled={busy} onclick={swap}>
		{factor.mode === 'totp' ? m.settings_ceremony_password_use_backup() : m.settings_ceremony_password_use_authenticator()}
	</Button>
{/if}
{#if factor.webauthn}
	<Button variant="tonal" size="sm" disabled={busy || keyDisabled} onclick={onkey}>
		<Icon icon="fingerprint" size={14} />{m.settings_ceremony_password_use_security_key()}
	</Button>
{/if}
