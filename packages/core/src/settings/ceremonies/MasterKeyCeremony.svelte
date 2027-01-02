<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { Segmented } from '$core/components/ui/segmented';
	import { Spinner } from '$core/components/ui/spinner';
	import Rich from '$core/i18n/Rich.svelte';
	import PhraseInput from '$core/recovery/PhraseInput.svelte';
	import PhraseQuizRows from '$core/recovery/PhraseQuizRows.svelte';
	import PhraseWords from '$core/recovery/PhraseWords.svelte';
	import { PhraseCopies } from '$core/recovery/phrase-copies.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import { m } from '$paraglide/messages.js';
	import CeremonyShell from '../CeremonyShell.svelte';
	import DoneScreen from '../DoneScreen.svelte';
	import { MasterKeyFlow, type MasterKeyPhase } from '../master-key-flow.svelte';
	import ProgressRun from '../ProgressRun.svelte';
	import FactorFields from './FactorFields.svelte';
	import PasswordCheckPane from './PasswordCheckPane.svelte';

	interface Props {
		accountId: string;
		onClose: () => void;
	}

	let { accountId, onClose }: Props = $props();

	// svelte-ignore state_referenced_locally
	const flow = new MasterKeyFlow(accountId);
	const copies = new PhraseCopies();
	const email = $derived(accounts.byId(accountId)?.email ?? '');
	let revealed = $state(false);
	let picker = $state<HTMLInputElement | null>(null);

	const STEPS: { label: () => string; phases: MasterKeyPhase[] }[] = [
		{ label: m.settings_ceremony_password_step_verify, phases: ['verify'] },
		{ label: m.settings_master_key_step_phrase, phases: ['phrase', 'confirm'] },
		{ label: m.settings_master_key_step_replace, phases: ['run', 'twofa'] },
		{ label: m.offline_kit_step_file, phases: ['file'] },
		{ label: m.settings_ceremony_password_step_done, phases: ['done'] }
	];
	const position = $derived(STEPS.findIndex((s) => s.phases.includes(flow.phase)));
	const replacing = $derived(flow.phase === 'run' && !flow.runError);
	const lines = [m.settings_master_key_line_lock(), m.settings_master_key_line_check(), m.settings_master_key_line_switch()];

	onMount(() => {
		void flow.prepare();
		return () => flow.leave();
	});

	function requestClose() {
		if (!replacing && !flow.target.busy) onClose();
	}

	async function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const picked = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (picked && (await flow.kit.check(picked))) flow.phase = 'done';
	}
</script>

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

{#snippet note(text: string, tone: 'hint' | 'bad' | 'busy', id?: string)}
	<p class="cer-note" {id} data-tone={tone} role={tone === 'bad' ? 'alert' : 'status'}>
		{#if text}
			{#if tone === 'bad'}<Icon icon="error" size={14} />{:else if tone === 'busy'}<Spinner size={15} />{/if}<span>{text}</span>
		{/if}
	</p>
{/snippet}

<CeremonyShell
	icon="skeleton-key"
	eyebrow={m.settings_security_keys_title()}
	title={m.settings_master_key_title()}
	steps={STEPS.map((s) => s.label())}
	step={position}
	onClose={requestClose}
>
	{#if flow.phase === 'verify'}
		<PasswordCheckPane check={flow.check} lede={m.settings_master_key_lede()} onconfirm={(withKey) => void flow.verify(withKey)} />
		<ul class="cer-points">
			<li><Icon icon="devices" size={16} /><span>{m.settings_master_key_point_devices()}</span></li>
			<li><Icon icon="passkey" size={16} /><span>{m.settings_master_key_point_passkeys()}</span></li>
			<li><Icon icon="info" size={16} /><span>{m.settings_master_key_point_mail_keys()}</span></li>
		</ul>
	{:else if flow.phase === 'phrase'}
		<div class="cer-pane">
			{#if flow.canKeep}
				<Segmented
					value={flow.mode}
					options={[
						{ value: 'keep', label: m.settings_master_key_words_keep() },
						{ value: 'new', label: m.settings_master_key_words_new() }
					]}
					onValueChange={(v) => (flow.mode = v === 'keep' ? 'keep' : 'new')}
					disabled={flow.checking}
					block
					aria-label={m.settings_master_key_words_choice()}
				/>
			{/if}
			{#if flow.mode === 'keep'}
				<div class="cer-instruct" id="master-key-words">{m.settings_master_key_words_enter()}</div>
				<PhraseInput
					bind:words={flow.typed}
					bad={flow.typedWrong}
					disabled={flow.checking}
					labelledby="master-key-words"
					describedby="master-key-words-note"
					oninput={() => {
						flow.typedWrong = false;
						flow.wordsError = '';
					}}
					onsubmit={() => void flow.confirmWords()}
				/>
				{@render note(flow.wordsError || m.settings_master_key_words_hint(), flow.wordsError ? 'bad' : 'hint', 'master-key-words-note')}
			{:else}
				<div class="cer-instruct"><Rich text={m.offline_kit_words_instruct()} tags={{ b: bold }} /></div>
				<PhraseWords words={flow.fresh} {revealed} label={m.offline_kit_words_label()}>
					{#snippet cover()}
						<Button variant="tonal" onclick={() => (revealed = true)}><Icon icon="eye" />{m.offline_kit_words_reveal()}</Button>
					{/snippet}
				</PhraseWords>
				<div class="phrase-acts">
					<Button variant="neutral" size="sm" disabled={!revealed} onclick={() => copies.copy(flow.fresh)}>
						<Icon icon={copies.copied ? 'check' : 'copy'} size={14} />{m.common_copy()}
					</Button>
					<Button variant="neutral" size="sm" disabled={!revealed} onclick={() => copies.download(flow.fresh, email)}>
						<Icon icon={copies.pdf ? 'check' : 'download'} size={14} />{m.recovery_start_way_pdf()}
					</Button>
				</div>
				{@render note(copies.error || m.settings_master_key_words_when(), copies.error ? 'bad' : 'hint')}
			{/if}
		</div>
	{:else if flow.phase === 'confirm' && flow.quiz}
		<div class="cer-pane">
			<div class="cer-instruct">{m.offline_kit_words_confirm()}</div>
			<PhraseQuizRows quiz={flow.quiz} />
		</div>
	{:else if flow.phase === 'run'}
		<div class="cer-pane">
			<ProgressRun label={m.settings_master_key_progress()} {lines} progress={flow.progress} />
			{@render note(flow.runError, 'bad')}
		</div>
	{:else if flow.phase === 'twofa'}
		<div class="cer-pane">
			<div class="cer-lede"><p>{m.settings_master_key_twofa_lede()}</p></div>
			<FactorFields
				factor={flow.target.factor}
				busy={flow.target.busy}
				onsubmit={() => void flow.confirmTarget()}
				onkey={() => void flow.confirmTarget(true)}
			/>
			{@render note(flow.target.error, 'bad')}
		</div>
	{:else if flow.phase === 'file'}
		<div class="cer-pane">
			<div class="cer-instruct">{m.settings_master_key_file_instruct()}</div>
			<div class="phrase-acts">
				<Button variant={flow.kit.saved ? 'neutral' : 'tonal'} disabled={!flow.kit.file || flow.kit.working} onclick={() => flow.kit.save()}>
					<Icon icon="download" size={15} />{m.offline_kit_file_save()}
				</Button>
				{#if !flow.kit.file && !flow.kit.working}
					<Button variant="neutral" onclick={() => flow.kit.load()}><Icon icon="sync" size={15} />{m.common_retry()}</Button>
				{/if}
			</div>
			<input bind:this={picker} class="file-pick" type="file" tabindex="-1" aria-hidden="true" accept=".json,application/json" onchange={pick} />
			{#if flow.kit.error}
				{@render note(flow.kit.error, 'bad')}
			{:else if flow.kit.working}
				{@render note(flow.kit.file ? m.offline_kit_file_checking() : m.offline_kit_file_preparing(), 'busy')}
			{:else}
				{@render note(flow.kit.file ? m.offline_kit_file_hint() : '', 'hint')}
			{/if}
		</div>
	{:else if flow.phase === 'done'}
		<DoneScreen icon="skeleton-key" title={m.settings_master_key_done_title()} desc={m.settings_master_key_done_desc()} />
	{/if}

	{#snippet footer()}
		{#if flow.phase === 'verify'}
			<Button variant="neutral" onclick={requestClose}>{m.common_cancel()}</Button>
			{#if flow.loadFailed}
				<Button variant="primary" onclick={() => void flow.prepare()}>{m.common_retry()}</Button>
			{:else}
				<Button variant="primary" disabled={!flow.check.ready} busy={flow.check.busy} busyLabel={m.settings_ceremony_password_checking()} onclick={() => void flow.verify()}>
					{m.common_continue()}
				</Button>
			{/if}
		{:else if flow.phase === 'phrase'}
			<Button variant="neutral" disabled={flow.checking} onclick={requestClose}>{m.common_cancel()}</Button>
			{#if flow.mode === 'keep'}
				<Button variant="primary" disabled={!flow.typedAll} busy={flow.checking} busyLabel={m.settings_ceremony_password_checking()} onclick={() => void flow.confirmWords()}>
					{m.settings_master_key_cta()}
				</Button>
			{:else}
				<Button variant="primary" disabled={!revealed} onclick={() => (flow.phase = 'confirm')}>{m.settings_ceremony_recovery_written_down()}</Button>
			{/if}
		{:else if flow.phase === 'confirm'}
			<Button variant="neutral" onclick={() => (flow.phase = 'phrase')}><Icon icon="back" size={15} />{m.common_back()}</Button>
			<Button variant="primary" disabled={!flow.quiz?.correct} onclick={() => void flow.run()}>{m.settings_master_key_cta()}</Button>
		{:else if flow.phase === 'run' && flow.runError}
			<Button variant="neutral" onclick={() => flow.restart()}>{m.settings_ceremony_password_start_over()}</Button>
			{#if flow.retryable}
				<Button variant="primary" onclick={() => void flow.run()}>{m.common_retry()}</Button>
			{/if}
		{:else if flow.phase === 'twofa'}
			<Button variant="neutral" disabled={flow.target.busy} onclick={() => flow.restart()}>{m.settings_ceremony_password_start_over()}</Button>
			<Button
				variant="primary"
				disabled={!flow.target.factor.ready}
				busy={flow.target.busy}
				busyLabel={m.settings_ceremony_password_verifying()}
				onclick={() => void flow.confirmTarget()}
			>
				{m.settings_ceremony_password_verify()}
			</Button>
		{:else if flow.phase === 'file'}
			<Button variant="neutral" onclick={() => (flow.phase = 'done')}>{m.offline_kit_file_later()}</Button>
			<Button
				variant="primary"
				disabled={!flow.kit.file}
				busy={flow.kit.working && !!flow.kit.file}
				busyLabel={m.offline_kit_file_checking()}
				onclick={() => picker?.click()}
			>
				{m.offline_kit_file_choose()}
			</Button>
		{:else if flow.phase === 'done'}
			<Button variant="primary" onclick={onClose}>{m.common_done()}</Button>
		{/if}
	{/snippet}
</CeremonyShell>

<style>
	.file-pick {
		display: none;
	}
</style>
