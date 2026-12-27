<script lang="ts">
	import { Spinner } from '$core/components/ui/spinner';
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import SecHead from '../SecHead.svelte';
	import Card from '../Card.svelte';
	import Row from '../Row.svelte';
	import { EXPORT_TOOL_URL } from '../exportTool';
	import { auth } from '$core/stores/auth.svelte';
	import { mailbox } from '$core/stores/mailbox.svelte';
	import { DEFAULT_QUERY } from '$core/mail/url';
	import { importBatch, type ImportItemStatus } from '$core/mail/import/importBatch.svelte';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';

	let fileInput = $state<HTMLInputElement>();
	let dragging = $state(false);
	let loaded = false;

	$effect(() => {
		const id = auth.accountId;
		if (!id || loaded) return;
		loaded = true;
		void importBatch.load(id);
	});

	const statusMeta: Record<ImportItemStatus, { icon: IconName | null; label: () => string; cls: string }> = {
		pending: { icon: 'snoozed', label: () => m.settings_import_status_queued(), cls: 'pending' },
		processing: { icon: null, label: () => m.settings_import_status_importing(), cls: 'processing' },
		done: { icon: 'selected', label: () => m.settings_import_status_imported(), cls: 'done' },
		duplicate: { icon: 'copy', label: () => m.settings_import_status_duplicate(), cls: 'dup' },
		failed: { icon: 'warning', label: () => m.settings_import_status_failed(), cls: 'failed' }
	};

	function fmtSize(bytes: number): string {
		if (bytes < 1024) return m.settings_import_size_b({ size: bytes });
		if (bytes < 1024 * 1024) return m.settings_import_size_kb({ size: (bytes / 1024).toFixed(0) });
		return m.settings_import_size_mb({ size: (bytes / (1024 * 1024)).toFixed(1) });
	}

	async function refreshMailbox() {
		try {
			await Promise.all([mailbox.refreshCounts(), mailbox.refresh([DEFAULT_QUERY])]);
		} catch {
		}
	}

	async function startRun() {
		await importBatch.run(() => void refreshMailbox());
	}

	async function ingest(files: File[]) {
		const emls = files.filter((f) => /\.eml$/i.test(f.name) || f.type === 'message/rfc822');
		if (emls.length === 0) return;
		await importBatch.addFiles(emls);
		void startRun();
	}

	function onPick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		if (input.files) void ingest([...input.files]);
		input.value = '';
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		if (e.dataTransfer?.files) void ingest([...e.dataTransfer.files]);
	}

	function onDragOver(e: DragEvent) {
		e.preventDefault();
		dragging = true;
	}

	function openPicker() {
		fileInput?.click();
	}

	function onZoneKey(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			openPicker();
		}
	}
</script>

<SecHead desc={m.settings_import_desc()} />

<Card id="import-mail" title={m.settings_import_title()}>
	{#if importBatch.locked}
		<div class="card-note warn">
			<Icon icon="secure" size={13} />
			<span>{m.settings_import_locked()}</span>
		</div>
	{/if}

	{#if !importBatch.running && importBatch.resumable > 0}
		<div class="card-note">
			<Icon icon="snoozed" size={13} />
			<span>
				<Rich text={m.settings_import_resumable({ count: importBatch.resumable })} tags={{ link: resumeLink }} />
			</span>
		</div>
	{/if}

	<div
		class="dropzone"
		class:drag={dragging}
		role="button"
		tabindex="0"
		onclick={openPicker}
		onkeydown={onZoneKey}
		ondrop={onDrop}
		ondragover={onDragOver}
		ondragleave={() => (dragging = false)}
	>
		<Icon icon="file-upload" size={26} />
		<div class="dz-t">{m.settings_import_drop()}</div>
		<div class="dz-d">{m.settings_import_drop_desc()}</div>
	</div>
	<input
		bind:this={fileInput}
		type="file"
		accept=".eml,message/rfc822"
		multiple
		class="hidden-input"
		aria-hidden="true"
		tabindex="-1"
		onchange={onPick}
	/>

	{#if importBatch.items.length > 0}
		<div class="imp-summary">
			<span class="imp-stat"><Icon icon="selected" size={14} />{m.settings_import_done({ count: importBatch.done })}</span>
			{#if importBatch.duplicate > 0}
				<span class="imp-stat dup"><Icon icon="copy" size={14} />{m.settings_import_duplicates({ count: importBatch.duplicate })}</span>
			{/if}
			{#if importBatch.failed > 0}
				<span class="imp-stat failed"><Icon icon="warning" size={14} />{m.settings_import_failed({ count: importBatch.failed })}</span>
			{/if}
			{#if importBatch.pending > 0}
				<span class="imp-stat pending">
					{#if importBatch.running}<Spinner size={14} />{:else}<Icon icon="snoozed" size={14} />{/if}
					{m.settings_import_pending({ count: importBatch.pending })}
				</span>
			{/if}
			<span class="imp-spacer"></span>
			{#if !importBatch.running && (importBatch.done + importBatch.duplicate + importBatch.failed) > 0}
				<Button variant="ghost" size="sm" onclick={() => void importBatch.clearCompleted()}>
					{m.settings_import_clear()}
				</Button>
			{/if}
		</div>

		<div class="imp-list">
			{#each importBatch.items as item (item.id)}
				{@const meta = statusMeta[item.status]}
				{@const Ic = meta.icon}
				<div class="imp-row {meta.cls}">
					<span class="imp-ic">{#if Ic}<Icon icon={Ic} size={16} />{:else}<Spinner size={16} />{/if}</span>
					<div class="imp-info">
						<div class="imp-name">{item.name}</div>
						<div class="imp-meta">
							{fmtSize(item.size)} · {meta.label()}{item.error ? ` · ${item.error}` : ''}
						</div>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</Card>

<Card title={m.settings_account_export_title()}>
	<Row id="export-data" t={m.settings_account_export_row()} d={m.settings_account_export_desc()}>
		<Button variant="neutral" size="sm" href={EXPORT_TOOL_URL} target="_blank" rel="noreferrer noopener">
			{m.settings_account_export_button()}<Icon icon="external" size={14} />
		</Button>
	</Row>
</Card>

{#snippet resumeLink(t: string)}<Button variant="link" onclick={startRun}>{t}</Button>{/snippet}

<style>
	.hidden-input {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		border: 0;
	}
	.dropzone {
		margin-top: 14px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 6px;
		padding: 30px 18px;
		border: 1.5px dashed var(--border);
		border-radius: var(--radius-control);
		corner-shape: var(--corner-control);
		color: var(--fg-muted);
		background: var(--bg-raised);
		cursor: pointer;
		text-align: center;
		transition: border-color 0.15s, background 0.15s;
	}
	.dropzone:hover,
	.dropzone:focus-visible {
		border-color: var(--pine-600);
		outline: none;
	}
	.dropzone.drag {
		border-color: var(--pine-600);
		background: var(--pine-100);
	}
	.dz-t {
		font-weight: 600;
		color: var(--fg);
	}
	.dz-d {
		font-size: 0.82rem;
	}
	.imp-summary {
		display: flex;
		align-items: center;
		gap: 14px;
		flex-wrap: wrap;
		margin-top: 16px;
		font-size: 0.85rem;
		font-weight: 600;
	}
	.imp-stat {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--success-700);
	}
	.imp-stat.dup {
		color: var(--fg-muted);
	}
	.imp-stat.failed {
		color: var(--danger-700);
	}
	.imp-stat.pending {
		color: var(--fg-muted);
	}
	.imp-spacer {
		flex: 1;
	}
	.imp-list {
		margin-top: 12px;
		display: flex;
		flex-direction: column;
		max-height: 360px;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: var(--radius-surface);
		corner-shape: var(--corner-control);
	}
	.imp-row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 9px 12px;
		border-bottom: 1px solid var(--border-row);
	}
	.imp-row:last-child {
		border-bottom: none;
	}
	.imp-ic {
		display: inline-flex;
		color: var(--fg-muted);
	}
	.imp-row.done .imp-ic {
		color: var(--success-700);
	}
	.imp-row.failed .imp-ic {
		color: var(--danger-700);
	}
	.imp-info {
		min-width: 0;
		flex: 1;
	}
	.imp-name {
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.imp-meta {
		font-size: 0.8rem;
		color: var(--fg-muted);
	}
</style>
