<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { Spinner } from '$core/components/ui/spinner';
	import Rich from '$core/i18n/Rich.svelte';
	import PhraseWords from '$core/recovery/PhraseWords.svelte';
	import PhraseQuizRows from '$core/recovery/PhraseQuizRows.svelte';
	import { KitFlow } from '$core/recovery/kit-flow.svelte';
	import { PhraseCopies } from '$core/recovery/phrase-copies.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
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
		why: m.offline_kit_step_why,
		words: m.offline_kit_step_words,
		confirm: m.offline_kit_step_confirm,
		file: m.offline_kit_step_file,
		done: m.settings_ceremony_recovery_step_done
	};

	let moved = $state<Step | null>(null);
	const step = $derived(moved ?? order[0]);

	// svelte-ignore state_referenced_locally
	const flow = new KitFlow(accountId);
	const copies = new PhraseCopies();
	const email = $derived(accounts.byId(accountId)?.email ?? '');
	let revealed = $state(false);
	let leaving = $state(false);
	let picker = $state<HTMLInputElement | null>(null);

	async function make() {
		if (await flow.prepare()) go('words');
	}

	async function activate() {
		if (!flow.quiz?.correct || !(await flow.activate())) return;
		go('file');
		flow.forgetWords();
		await flow.load();
	}

	async function checkFile(picked: File) {
		if (await flow.check(picked)) go('done');
	}

	function pick(e: Event & { currentTarget: HTMLInputElement }) {
		const picked = e.currentTarget.files?.[0];
		e.currentTarget.value = '';
		if (picked) void checkFile(picked);
	}

	function go(next: Step) {
		flow.error = '';
		moved = next;
	}

	function requestClose() {
		if (flow.working && step === 'confirm') return;
		if (flow.kit && revealed) leaving = true;
		else onClose();
	}

	onMount(() => {
		if (mode === 'file') void flow.load();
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
	icon="support"
	eyebrow={m.settings_security_recovery_title()}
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
			{@render note(flow.blocked ? m.offline_kit_desc_unavailable() : flow.error, 'bad')}
		</div>
	{:else if step === 'words' && flow.kit}
		{@const words = flow.kit.words}
		<div class="cer-pane">
			<div class="cer-instruct"><Rich text={m.offline_kit_words_instruct()} tags={{ b: bold }} /></div>
			<PhraseWords {words} {revealed} label={m.offline_kit_words_label()}>
				{#snippet cover()}
					<Button variant="tonal" onclick={() => (revealed = true)}>
						<Icon icon="eye" />{m.offline_kit_words_reveal()}
					</Button>
				{/snippet}
			</PhraseWords>
			<div class="phrase-acts">
				<Button variant="neutral" size="sm" disabled={!revealed} onclick={() => copies.copy(words)}>
					<Icon icon={copies.copied ? 'check' : 'copy'} size={14} />{m.common_copy()}
				</Button>
				<Button variant="neutral" size="sm" disabled={!revealed} onclick={() => copies.download(words, email)}>
					<Icon icon={copies.pdf ? 'check' : 'download'} size={14} />{m.recovery_start_way_pdf()}
				</Button>
			</div>
			{@render note(copies.error || m.settings_ceremony_recovery_reveal_sub(), copies.error ? 'bad' : 'hint')}
		</div>
	{:else if step === 'confirm' && flow.quiz}
		<div class="cer-pane">
			<div class="cer-instruct">{m.offline_kit_words_confirm()}</div>
			<PhraseQuizRows quiz={flow.quiz} disabled={flow.working} />
			<Button variant="link" class="quiz-back" disabled={flow.working} onclick={() => go('words')}>
				<Icon icon="eye" size={14} />{m.offline_kit_words_again()}
			</Button>
			{@render note(flow.error, 'bad')}
		</div>
	{:else if step === 'file'}
		<div class="cer-pane">
			<div class="cer-instruct">{m.offline_kit_file_instruct()}</div>
			<div class="phrase-acts">
				<Button variant={flow.saved ? 'neutral' : 'tonal'} disabled={!flow.file || flow.working} onclick={() => flow.save()}>
					<Icon icon="download" size={15} />{m.offline_kit_file_save()}
				</Button>
				{#if !flow.file && !flow.working}
					<Button variant="neutral" onclick={() => flow.load()}><Icon icon="sync" size={15} />{m.common_retry()}</Button>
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
			{#if flow.error}
				{@render note(flow.error, 'bad')}
			{:else if flow.working}
				{@render note(flow.file ? m.offline_kit_file_checking() : m.offline_kit_file_preparing(), 'busy')}
			{:else}
				{@render note(flow.file ? m.offline_kit_file_hint() : '', 'hint')}
			{/if}
		</div>
	{:else if step === 'done'}
		<DoneScreen icon="check" title={m.offline_kit_done_title()} desc={m.offline_kit_done_desc()} />
	{/if}

	{#snippet footer()}
		{#if step === 'why'}
			<Button variant="neutral" onclick={onClose}>{m.common_cancel()}</Button>
			<Button variant="primary" busy={flow.working} busyLabel={m.settings_ceremony_recovery_generating()} onclick={make}>
				{m.offline_kit_start()}
			</Button>
		{:else if step === 'words'}
			<Button variant="neutral" onclick={() => go('why')}><Icon icon="back" size={15} />{m.common_back()}</Button>
			<Button variant="primary" disabled={!revealed} onclick={() => go('confirm')}>{m.settings_ceremony_recovery_written_down()}</Button>
		{:else if step === 'confirm'}
			<Button variant="neutral" disabled={flow.working} onclick={() => go('words')}><Icon icon="back" size={15} />{m.common_back()}</Button>
			<Button variant="primary" disabled={!flow.quiz?.correct} busy={flow.working} busyLabel={m.settings_ceremony_recovery_saving()} onclick={activate}>
				{m.common_continue()}
			</Button>
		{:else if step === 'file'}
			<Button variant="neutral" onclick={onClose}>{m.offline_kit_file_later()}</Button>
			<Button variant="primary" disabled={!flow.file} busy={flow.working && !!flow.file} busyLabel={m.offline_kit_file_checking()} onclick={() => picker?.click()}>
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
