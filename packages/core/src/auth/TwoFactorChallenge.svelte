<script lang="ts">
	import type { Snippet } from 'svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import ChoiceRow from '$core/auth/form/ChoiceRow.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import { advance } from '$core/auth/advance';
	import type { IconName } from '$core/icons/liaison';
	import type { TwoFactorMethod } from '$core/api/types';
	import { BACKUP_CODE_MAX_LENGTH, BACKUP_CODE_MIN_LENGTH, BACKUP_CODE_PLACEHOLDER } from '$core/auth/backup-codes';
	import { webauthnSupported } from '$core/auth/webauthn';
	import CodeCells from '$core/auth/form/CodeCells.svelte';
	import TextField from '$core/auth/form/TextField.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		email: string;
		methods: TwoFactorMethod[];
		busy: boolean;
		sealed?: boolean;
		sealedLabel?: string;
		error: string | null;
		keyNotice?: string | null;
		lede?: Snippet;
		steps?: { total: number; current: number };
		backLabel?: string;
		onTotp: (code: string) => void;
		onBackupCode: (code: string) => void;
		onWebauthn: () => void;
		onBack: () => void;
	}

	let {
		email,
		methods,
		busy,
		sealed = false,
		sealedLabel,
		error,
		keyNotice = null,
		lede,
		steps,
		backLabel,
		onTotp,
		onBackupCode,
		onWebauthn,
		onBack
	}: Props = $props();

	type MethodId = 'app' | 'key' | 'backup';

	const META: Record<MethodId, { icon: IconName; label: () => string; pick: () => string }> = {
		app: { icon: 'phone', label: () => m.auth_2fa_method_app(), pick: () => m.auth_2fa_method_app_pick() },
		key: { icon: 'passkey', label: () => m.auth_2fa_method_key(), pick: () => m.auth_2fa_method_key_pick() },
		backup: { icon: 'keyboard', label: () => m.auth_2fa_method_backup(), pick: () => m.auth_2fa_method_backup_pick() }
	};

	const backText = $derived(backLabel ?? m.auth_2fa_back_to_sign_in());

	const available = $derived.by<MethodId[]>(() => {
		const out: MethodId[] = [];
		if (methods.includes('webauthn') && webauthnSupported()) out.push('key');
		if (methods.includes('totp')) out.push('app');
		if (methods.includes('backupCode')) out.push('backup');
		return out.length > 0 ? out : ['backup'];
	});

	let method = $derived<MethodId>(available[0]);
	let view = $state<'challenge' | 'switch'>('challenge');
	let code = $state('');
	let bcode = $state('');
	let editedSinceError = $state(false);
	let keyAttempted = $state(false);

	const showBad = $derived(error !== null && !editedSinceError);

	$effect(() => {
		if (error !== null) editedSinceError = false;
	});

	$effect(() => {
		if (method === 'key' && view === 'challenge' && !busy && !keyAttempted) {
			keyAttempted = true;
			onWebauthn();
		}
	});

	function switchTo(id: MethodId) {
		advance(() => {
			method = id;
			view = 'challenge';
			code = '';
			bcode = '';
			editedSinceError = true;
			keyAttempted = false;
		});
	}

	function verifyCode() {
		if (code.length < 6 || busy) return;
		onTotp(code);
	}

	function verifyBackup() {
		if (bcode.trim().length < BACKUP_CODE_MIN_LENGTH || busy) return;
		onBackupCode(bcode.trim());
	}

	function verify() {
		if (method === 'app') verifyCode();
		else if (method === 'backup') verifyBackup();
	}

	function backupCase(raw: string): string {
		editedSinceError = true;
		return raw.toUpperCase();
	}

	function retryKey() {
		if (busy) return;
		editedSinceError = true;
		onWebauthn();
	}
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}
{#snippet retry(t: string)}<Button variant="link" onclick={retryKey}>{t}</Button>{/snippet}
{#snippet addr(t: string)}<span class="mono">{t}</span>{/snippet}
{#snippet hint()}
	{#if method === 'app'}<Rich text={m.auth_2fa_code_hint({ email })} tags={{ addr }} />
	{:else if method === 'backup'}{m.auth_2fa_backup_hint()}
	{:else}<Rich text={m.auth_2fa_key_lede({ email })} tags={{ addr }} />{/if}
{/snippet}

{#if view === 'switch'}
	<AuthStep title={m.auth_2fa_switch_title()} lede={m.auth_2fa_switch_lede()} {steps} gate="half">
		<div class="af-choices">
			{#each available.filter((id) => id !== method) as id (id)}
				<ChoiceRow icon={META[id].icon} title={META[id].label()} detail={META[id].pick()} onclick={() => switchTo(id)} />
			{/each}
		</div>
		<p class="af-row"><Button variant="linkMuted" onclick={() => advance(() => (view = 'challenge'))}>{m.common_back()}</Button></p>
	</AuthStep>
{:else}
	<AuthStep title={m.auth_2fa_title()} lede={hint} {steps} gate="half" onsubmit={verify}>
		{#if lede}<Note>{@render lede()}</Note>{/if}
		{#if method === 'app'}
			<CodeCells
				id="twofa-code"
				bind:value={code}
				label={m.auth_s_2fa_code_label()}
				invalid={showBad}
				describedby="twofa-msg"
				disabled={busy}
				focus
				onedit={() => (editedSinceError = true)}
				onenter={verifyCode}
			/>
		{:else if method === 'backup'}
			<TextField
				id="twofa-backup"
				bind:value={bcode}
				label={m.auth_2fa_method_backup()}
				placeholder={BACKUP_CODE_PLACEHOLDER}
				mono
				maxlength={BACKUP_CODE_MAX_LENGTH}
				invalid={showBad}
				describedby="twofa-msg"
				disabled={busy}
				focus
				normalize={backupCase}
			/>
		{/if}
		{#if sealed}
			<Status tone="ok" reserve="tall">{sealedLabel ?? m.auth_login_signed_in()}</Status>
		{:else if method === 'key'}
			<Status id="twofa-msg" tone={busy ? 'busy' : showBad ? 'bad' : 'hint'} reserve="tall">
				{#if busy}
					<Rich text={m.auth_2fa_key_busy()} tags={{ b: bold }} />
				{:else if showBad}
					<Rich text={m.auth_2fa_key_failed()} tags={{ b: bold, retry }} />
				{:else if keyNotice}
					<span role="alert"><Rich text={m.auth_2fa_key_notice({ notice: keyNotice })} tags={{ retry }} /></span>
				{:else}
					<Rich text={m.auth_2fa_key_waiting()} tags={{ b: bold, retry }} />
				{/if}
			</Status>
		{:else if method === 'app'}
			<Status id="twofa-msg" tone={showBad ? 'bad' : 'hint'} reserve="tall">
				{showBad ? m.auth_2fa_code_mismatch() : m.auth_2fa_code_refresh()}
			</Status>
		{:else}
			<Status id="twofa-msg" tone={showBad ? 'bad' : 'hint'} reserve="tall">{showBad ? m.auth_2fa_backup_invalid() : ''}</Status>
		{/if}
		{#if method === 'app'}
			<AuthPrimary type="submit" disabled={code.length < 6 || sealed} busy={busy && !sealed} busyLabel={m.auth_2fa_checking()}>{m.auth_2fa_verify_code()}</AuthPrimary>
		{:else if method === 'key'}
			<AuthPrimary disabled={sealed} busy={busy && !sealed} busyLabel={m.auth_2fa_checking()} onclick={retryKey}>{m.auth_2fa_key_start()}</AuthPrimary>
		{:else}
			<AuthPrimary type="submit" disabled={bcode.trim().length < BACKUP_CODE_MIN_LENGTH || sealed} busy={busy && !sealed} busyLabel={m.auth_2fa_checking()}>{m.auth_2fa_use_backup()}</AuthPrimary>
		{/if}
		<p class="af-row">
			{#if available.length > 1}
				<Button variant="link" disabled={busy} onclick={() => advance(() => (view = 'switch'))}>{m.auth_2fa_try_another()}</Button>
			{/if}
			<Button variant="linkMuted" disabled={busy} onclick={onBack}>{backText}</Button>
		</p>
	</AuthStep>
{/if}
