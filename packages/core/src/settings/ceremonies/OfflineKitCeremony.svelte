<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { Spinner } from '$core/components/ui/spinner';
	import { accountHeadMessage } from '$core/auth/account-head-message';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import Rich from '$core/i18n/Rich.svelte';
	import PhraseWords from '$core/recovery/PhraseWords.svelte';
	import PhraseQuizRows from '$core/recovery/PhraseQuizRows.svelte';
	import { PhraseQuiz } from '$core/recovery/quiz.svelte';
	import { readKitFile, saveKitFile } from '$core/recovery/kit-file';
	import { confirmSavedFile, kitFilename, latestKit, OfflineKitError, prepareKit, storeKit, type PreparedKit } from '$core/recovery/offline-kit';
	import type { RecoveryKitPackage } from '$core/api/recoveryKits';
	import { m } from '$paraglide/messages.js';
	import CeremonyShell from '../CeremonyShell.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import SecretLeaveConfirm from '../SecretLeaveConfirm.svelte';

	interface Props {
		accountId: string;
		mode: 'create' | 'file';
		replacing?: boolean;
		onClose: () => void;
	}

	let { accountId, mode, replacing = false, onClose }: Props = $props();

	type Step = 'why' | 'words' | 'confirm' | 'file' | 'done';

	const order: Step[] = $derived(mode === 'create' ? ['why', 'words', 'confirm', 'file', 'done'] : ['file', 'done']);
	const labels: Record<Step, () => string> = {
		why: m.settings_ceremony_recovery_step_why,
		words: m.offline_kit_step_words,
		confirm: m.settings_ceremony_recovery_step_confirm,
		file: m.offline_kit_step_file,
		done: m.settings_ceremony_recovery_step_done
	};

	let moved = $state<Step | null>(null);
	const step = $derived(moved ?? order[0]);

	let kit = $state.raw<PreparedKit | null>(null);
	let quiz = $state.raw<PhraseQuiz | null>(null);
	let file = $state.raw<{ stored: RecoveryKitPackage; pkg: Uint8Array } | null>(null);
	let revealed = $state(false);
	let copied = $state(false);
	let saved = $state(false);
	let working = $state(false);
	let leaving = $state(false);
	let error = $state('');
	let picker = $state<HTMLInputElement | null>(null);

	function message(err: unknown, fallback: () => string): string {
		if (err instanceof OfflineKitError) {
			if (err.code === 'locked') return m.settings_ceremony_recovery_err_locked();
			if (err.code === 'older-file') return m.offline_kit_err_older();
			if (err.code === 'other-file' || err.code === 'context') return m.offline_kit_err_other();
		}
		return accountHeadMessage(err) ?? fallback();
	}

	async function work(run: () => Promise<void>, fallback: (err: unknown) => string) {
		if (working) return;
		working = true;
		error = '';
		try {
			await run();
		} catch (err) {
			if (isReauthenticationRequired(err)) return;
			console.warn('offline kit', err);
			error = fallback(err);
		} finally {
			working = false;
		}
	}

	const make = () =>
		work(
			async () => {
				kit ??= await prepareKit(accountId);
				quiz ??= new PhraseQuiz(kit.words);
				moved = 'words';
			},
			(err) => message(err, m.offline_kit_create_failed)
		);

	const store = () =>
		work(
			async () => {
				if (!kit) return;
				file = { stored: await storeKit(accountId, kit), pkg: kit.pkg };
				kit = null;
				quiz = null;
				moved = 'file';
			},
			(err) => message(err, m.offline_kit_store_failed)
		);

	const load = () =>
		work(
			async () => {
				file = await latestKit(accountId);
			},
			(err) => message(err, m.offline_kit_file_failed)
		);

	const save = () =>
		work(
			async () => {
				if (!file) return;
				await saveKitFile(file.pkg, kitFilename(file.stored.kitId, file.stored.snapshotRevision));
				saved = true;
			},
			() => m.offline_kit_file_failed()
		);

	const checkFile = (picked: File) =>
		work(
			async () => {
				if (!file) return;
				await confirmSavedFile(accountId, file.stored, await readKitFile(picked));
				moved = 'done';
			},
			(err) => message(err, err instanceof OfflineKitError ? m.offline_kit_err_damaged : m.offline_kit_err_check)
		);

	function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const picked = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (picked) void checkFile(picked);
	}

	async function copy() {
		if (!kit) return;
		error = '';
		try {
			await navigator.clipboard.writeText(kit.words.join(' '));
			copied = true;
		} catch (err) {
			console.warn('offline kit: clipboard write failed', err);
			error = m.settings_secret_copy_failed();
		}
	}

	function go(next: Step) {
		error = '';
		moved = next;
	}

	function requestClose() {
		if (working && step === 'confirm') return;
		if (kit && revealed) leaving = true;
		else onClose();
	}

	onMount(() => {
		if (mode === 'file') void load();
	});
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

{#snippet note(text: string, tone: 'hint' | 'bad' | 'busy')}
	<p class="cer-note" data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
		{#if text}
			{#if tone === 'bad'}<Icon icon="error" size={14} />{:else if tone === 'busy'}<Spinner size={15} />{/if}<span>{text}</span>
		{/if}
	</p>
{/snippet}

<CeremonyShell
	icon="archive"
	eyebrow={m.settings_security_group_access()}
	title={m.offline_kit_title()}
	steps={order.map((s) => labels[s]())}
	step={order.indexOf(step)}
	onClose={requestClose}
>
	{#if step === 'why'}
		<div class="cer-pane">
			<div class="cer-lede">
				<p><Rich text={m.offline_kit_why_lede()} tags={{ b: bold }} /></p>
				{#if replacing}<p>{m.offline_kit_why_replace()}</p>{/if}
			</div>
			<ul class="cer-points">
				<li><Icon icon="warning" size={16} /><span>{m.offline_kit_point_apart()}</span></li>
				<li><Icon icon="passkey" size={16} /><span>{m.offline_kit_point_keys()}</span></li>
				<li><Icon icon="support" size={16} /><span>{m.offline_kit_point_phrase()}</span></li>
			</ul>
			{@render note(error, 'bad')}
		</div>
	{:else if step === 'words' && kit}
		<div class="cer-pane">
			<div class="cer-instruct"><Rich text={m.offline_kit_words_instruct()} tags={{ b: bold }} /></div>
			<PhraseWords words={kit.words} {revealed} label={m.offline_kit_words_label()}>
				{#snippet cover()}
					<Button variant="tonal" onclick={() => (revealed = true)}>
						<Icon icon="eye" />{m.offline_kit_words_reveal()}
					</Button>
				{/snippet}
			</PhraseWords>
			<div class="phrase-acts">
				<Button variant="neutral" size="sm" disabled={!revealed} onclick={copy}>
					<Icon icon={copied ? 'check' : 'copy'} size={14} />{m.common_copy()}
				</Button>
			</div>
			{@render note(error || m.settings_ceremony_recovery_reveal_sub(), error ? 'bad' : 'hint')}
		</div>
	{:else if step === 'confirm' && quiz}
		<div class="cer-pane">
			<div class="cer-instruct">{m.offline_kit_words_confirm()}</div>
			<PhraseQuizRows {quiz} disabled={working} />
			<Button variant="link" class="quiz-back" disabled={working} onclick={() => go('words')}>
				<Icon icon="eye" size={14} />{m.offline_kit_words_again()}
			</Button>
			{@render note(error, 'bad')}
		</div>
	{:else if step === 'file'}
		<div class="cer-pane">
			<div class="cer-instruct">{m.offline_kit_file_instruct()}</div>
			<div class="phrase-acts">
				<Button variant={saved ? 'neutral' : 'tonal'} disabled={!file || working} onclick={save}>
					<Icon icon="download" size={15} />{m.offline_kit_file_save()}
				</Button>
				{#if !file && !working}
					<Button variant="neutral" onclick={load}><Icon icon="sync" size={15} />{m.common_retry()}</Button>
				{/if}
			</div>
			<input
				bind:this={picker}
				class="file-pick"
				type="file"
				tabindex="-1"
				aria-hidden="true"
				accept=".json,application/json"
				onchange={pick}
			/>
			{#if error}
				{@render note(error, 'bad')}
			{:else if working}
				{@render note(file ? m.offline_kit_file_checking() : m.offline_kit_file_preparing(), 'busy')}
			{:else}
				{@render note(file ? m.offline_kit_file_hint() : '', 'hint')}
			{/if}
		</div>
	{:else if step === 'done'}
		<DoneScreen icon="check" title={m.offline_kit_done_title()} desc={m.offline_kit_done_desc()} />
	{/if}

	{#snippet footer()}
		{#if step === 'why'}
			<Button variant="neutral" onclick={onClose}>{m.common_cancel()}</Button>
			<Button variant="primary" busy={working} busyLabel={m.settings_ceremony_recovery_generating()} onclick={make}>
				{m.offline_kit_start()}
			</Button>
		{:else if step === 'words'}
			<Button variant="neutral" onclick={() => go('why')}><Icon icon="back" size={15} />{m.common_back()}</Button>
			<Button variant="primary" disabled={!revealed} onclick={() => go('confirm')}>{m.settings_ceremony_recovery_written_down()}</Button>
		{:else if step === 'confirm'}
			<Button variant="neutral" disabled={working} onclick={() => go('words')}><Icon icon="back" size={15} />{m.common_back()}</Button>
			<Button variant="primary" disabled={!quiz?.correct} busy={working} busyLabel={m.settings_ceremony_recovery_saving()} onclick={store}>
				{m.common_continue()}
			</Button>
		{:else if step === 'file'}
			<Button variant="neutral" onclick={onClose}>{m.offline_kit_file_later()}</Button>
			<Button variant="primary" disabled={!file} busy={working && !!file} busyLabel={m.offline_kit_file_checking()} onclick={() => picker?.click()}>
				{m.offline_kit_file_choose()}
			</Button>
		{:else}
			<Button variant="primary" onclick={onClose}>{m.common_done()}</Button>
		{/if}
	{/snippet}
</CeremonyShell>

{#if leaving}
	<SecretLeaveConfirm desc={m.offline_kit_leave()} onStay={() => (leaving = false)} onLeave={onClose} />
{/if}

<style>
	.file-pick {
		display: none;
	}
</style>
