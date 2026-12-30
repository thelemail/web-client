<script lang="ts">
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import PasswordField from '$core/auth/PasswordField.svelte';
	import { advance } from '$core/auth/advance';
	import FormError from '$core/auth/form/FormError.svelte';
	import Note from '$core/auth/form/Note.svelte';
	import Status from '$core/auth/form/Status.svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { i18n } from '$core/i18n/locale.svelte';
	import { keystore } from '$core/keystore/keystore-client';
	import { MIN_PASSPHRASE_LEN } from '$core/keystore/recoverykit/kit';
	import { PHRASE_WORDS } from '$core/keystore/recoverykit/phrase';
	import type { RecoveryKitRefusal, RecoveryKitSummary } from '$core/keystore/protocol';
	import { policyMonitor } from '$core/policy/status.svelte';
	import { platform } from '$platform';
	import { m } from '$paraglide/messages.js';
	import { checkKitEvidence, type EvidenceStatus } from './evidence';
	import { readKitFile } from './kit-file';
	import { OfflineKitError } from './offline-kit';
	import PhraseInput from './PhraseInput.svelte';

	const EVIDENCE: Record<EvidenceStatus, () => string> = {
		confirmed: m.offline_kit_evidence_confirmed,
		unconfirmed: m.offline_kit_evidence_unconfirmed,
		absent: m.offline_kit_evidence_absent
	};
	const blank = () => Array<string>(PHRASE_WORDS).fill('');

	let pkg = $state.raw<Uint8Array | null>(null);
	let fileName = $state('');
	let words = $state(blank());
	let opened = $state.raw<{ summary: RecoveryKitSummary; evidence: EvidenceStatus } | null>(null);
	let busy = $state(false);
	let error = $state('');
	let badWords = $state(false);
	let passphrase = $state('');
	let repeat = $state('');
	let saved = $state(false);
	let picker = $state<HTMLInputElement | null>(null);

	const filled = $derived(words.every((w) => w.length > 0));
	const mismatch = $derived(repeat.length > 0 && !passphrase.startsWith(repeat));
	const canExport = $derived(passphrase.length >= MIN_PASSPHRASE_LEN && repeat === passphrase);
	const captured = $derived(
		opened ? new Intl.DateTimeFormat(i18n.tag, { dateStyle: 'long', timeStyle: 'short' }).format(new Date(opened.summary.capturedAt)) : ''
	);
	const privateKeys = $derived(opened?.summary.keys.filter((k) => k.fingerprint).length ?? 0);

	function explain(code: RecoveryKitRefusal['code']): string {
		if (code === 'phrase') return m.offline_kit_open_err_words();
		if (code === 'decrypt') return m.offline_kit_open_err_match();
		return m.offline_kit_open_err_damaged();
	}

	async function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const file = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (!file) return;
		error = '';
		pkg = null;
		fileName = '';
		try {
			pkg = await readKitFile(file);
			fileName = file.name;
		} catch (err) {
			console.warn('offline kit: file read failed', err);
			error = err instanceof OfflineKitError ? m.offline_kit_open_err_damaged() : m.offline_kit_open_err_other();
		}
	}

	async function open() {
		if (!pkg || !filled || busy) return;
		busy = true;
		error = '';
		badWords = false;
		try {
			const res = await keystore.openRecoveryKit({ pkg, phrase: words.join(' ') });
			if (!res.ok) {
				console.warn('offline kit refused', res.code, res.message);
				badWords = res.code === 'phrase';
				error = explain(res.code);
				return;
			}
			await policyMonitor.read().catch((err) => console.warn('offline kit: stored policy unavailable', err));
			const next = { summary: res.summary, evidence: await checkKitEvidence(res.summary) };
			advance(() => (opened = next));
		} catch (err) {
			console.warn('offline kit: open failed', err);
			error = m.offline_kit_open_err_other();
		} finally {
			busy = false;
		}
	}

	async function exportKeys() {
		if (!pkg || !opened || !canExport || busy) return;
		busy = true;
		error = '';
		saved = false;
		try {
			const res = await keystore.exportRecoveryKit({ pkg, phrase: words.join(' '), passphrase });
			if (!res.ok) throw new OfflineKitError(res.code);
			const blob = new Blob([res.keys.map((k) => k.armored.trimEnd() + '\n').join('\n')], { type: 'application/pgp-keys' });
			await platform.saveBlob(blob, `thelemail-keys-${opened.summary.kitId.slice(0, 8)}.asc`);
			saved = true;
			passphrase = '';
			repeat = '';
		} catch (err) {
			console.warn('offline kit: export failed', err);
			error = m.offline_kit_export_failed();
		} finally {
			busy = false;
		}
	}

	function restart() {
		advance(() => {
			opened = null;
			pkg = null;
			fileName = '';
			words = blank();
			passphrase = '';
			repeat = '';
			saved = false;
			error = '';
		});
	}
</script>

<svelte:head>
	<title>{m.offline_kit_open_page_title()}</title>
</svelte:head>

{#if !opened}
	<AuthStep title={m.offline_kit_open_title()} lede={m.offline_kit_open_lede()} width="wide" compact gate="closed" onsubmit={open}>
		<input bind:this={picker} class="af-hidden-user" type="file" tabindex="-1" aria-hidden="true" accept=".json,application/json" onchange={pick} />
		<Button variant={pkg ? 'neutral' : 'tonal'} block disabled={busy} onclick={() => picker?.click()}>
			<Icon icon={pkg ? 'check' : 'file-upload'} size={15} /><span class="truncate">{fileName || m.offline_kit_open_choose()}</span>
		</Button>
		<div class="field">
			<div class="lab"><span class="lbl" id="kit-words-label">{m.offline_kit_open_words()}</span></div>
			<PhraseInput
				bind:words
				bad={badWords}
				disabled={busy}
				labelledby="kit-words-label"
				describedby="kit-words-msg"
				oninput={() => {
					badWords = false;
					error = '';
				}}
				onsubmit={open}
			/>
			<Status id="kit-words-msg" tone={error ? 'bad' : 'hint'} reserve="tall">{error || m.offline_kit_open_words_tip()}</Status>
		</div>
		<AuthPrimary type="submit" disabled={!pkg || !filled} {busy} busyLabel={m.offline_kit_open_busy()}>{m.offline_kit_open_submit()}</AuthPrimary>
	</AuthStep>
{:else}
	<AuthStep
		title={m.offline_kit_opened_title()}
		lede={m.offline_kit_opened_lede({ date: captured })}
		width="wide"
		compact
		gate="open"
		onsubmit={exportKeys}
	>
		<dl class="af-facts">
			<div><dt>{m.offline_kit_opened_account()}</dt><dd class="mono">{opened.summary.accountId}</dd></div>
			<div><dt>{m.offline_kit_opened_file()}</dt><dd>{opened.summary.snapshotRevision}</dd></div>
			<div><dt>{m.offline_kit_opened_keys()}</dt><dd>{privateKeys}</dd></div>
			<div><dt>{m.offline_kit_opened_log()}</dt><dd>{EVIDENCE[opened.evidence]()}</dd></div>
		</dl>
		<Note icon="warning">{m.offline_kit_point_apart()}</Note>
		<PasswordField
			id="kit-passphrase"
			label={m.offline_kit_export_label()}
			bind:value={passphrase}
			autocomplete="new-password"
			describedby="kit-export-msg"
			disabled={busy}
		/>
		<div class="field">
			<PasswordField
				id="kit-passphrase-repeat"
				label={m.offline_kit_export_confirm()}
				bind:value={repeat}
				autocomplete="new-password"
				invalid={mismatch}
				describedby="kit-export-msg"
				disabled={busy}
			/>
			<Status id="kit-export-msg" tone={mismatch ? 'bad' : saved && !passphrase ? 'ok' : 'hint'} reserve="tall">
				{mismatch ? m.offline_kit_export_mismatch() : saved && !passphrase ? m.offline_kit_export_saved() : m.offline_kit_export_hint()}
			</Status>
		</div>
		{#if error}<FormError>{error}</FormError>{/if}
		<AuthPrimary type="submit" disabled={!canExport} {busy} busyLabel={m.offline_kit_export_busy()}>{m.offline_kit_export_submit()}</AuthPrimary>
		<p class="af-row"><Button variant="linkMuted" disabled={busy} onclick={restart}>{m.offline_kit_open_another()}</Button></p>
	</AuthStep>
{/if}
