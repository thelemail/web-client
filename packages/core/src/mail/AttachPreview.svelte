<script lang="ts">
	import { Progress } from '$core/components/ui/progress';
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { faPaperclip, faXmark } from '@fortawesome/pro-regular-svg-icons';
	import { SvelteMap } from 'svelte/reactivity';
	import type { Attachment } from './attachmentUpload';
	import { canPreview, fileKind } from './previewKind';
	import AttachmentViewer, { type PreviewItem } from './AttachmentViewer.svelte';

	interface Props {
		files: Attachment[];
		onRemove?: (id: string) => void;
		onRetry?: (id: string) => void;
		rows?: boolean;
	}

	let { files, onRemove, onRetry, rows = false }: Props = $props();

	function failed(a: Attachment): boolean {
		return a.status === 'error' || a.status === 'cancelled';
	}

	function stateLabel(a: Attachment): string {
		if (a.status === 'ready') return m.mail_attach_ready();
		if (a.retrying) return m.mail_attach_retrying();
		if (a.status === 'error' && a.failure === 'refused') return m.mail_attach_err_refused();
		if (failed(a)) return m.mail_attach_upload_failed();
		if (a.status === 'encrypting') return m.mail_attach_encrypting();
		return m.mail_attach_uploading();
	}

	function formatSize(n: number): string {
		if (n < 1024) return m.mail_size_bytes({ size: n });
		if (n < 1024 * 1024) return m.mail_size_kb({ size: (n / 1024).toFixed(0) });
		return m.mail_size_mb({ size: (n / (1024 * 1024)).toFixed(1) });
	}

	const previewItems = $derived<PreviewItem[]>(
		files
			.filter((a) => canPreview(a.file.type, a.file.name, a.file.size))
			.map((a) => ({ kind: 'local', id: a.id, file: a.file }))
	);

	let viewing = $state<number | null>(null);

	function open(id: string) {
		const at = previewItems.findIndex((it) => it.id === id);
		if (at >= 0) viewing = at;
	}

	const previewUrls = new SvelteMap<string, string>();

	$effect(() => {
		const ids = new Set(files.map((a) => a.id));
		for (const a of files) {
			if (!previewUrls.has(a.id) && a.file.type.startsWith('image/')) {
				previewUrls.set(a.id, URL.createObjectURL(a.file));
			}
		}
		for (const id of [...previewUrls.keys()]) {
			if (!ids.has(id)) {
				const url = previewUrls.get(id);
				if (url) URL.revokeObjectURL(url);
				previewUrls.delete(id);
			}
		}
	});

	$effect(() => {
		return () => {
			for (const url of previewUrls.values()) URL.revokeObjectURL(url);
			previewUrls.clear();
		};
	});
</script>

{#if files.length > 0}
	<div class="att-preview" class:rows>
		{#if !rows}
			<div class="apv-head">
				<Icon icon={faPaperclip} size={13} />
				{m.mail_attach_count({ count: files.length })}
			</div>
		{/if}
		<div class="apv-grid">
			{#each files as a (a.id)}
				{@const k = fileKind(a.file.name)}
				{@const url = previewUrls.get(a.id)}
				{@const Ic = k.icon}
				{@const canOpen = canPreview(a.file.type, a.file.name, a.file.size)}
				<div class="apv-card" class:open={canOpen} class:failed={failed(a)} title={a.file.name}>
					<svelte:element
						this={canOpen ? 'button' : 'div'}
						class="apv-thumb k-{k.cls}"
						role={canOpen ? undefined : 'presentation'}
						type={canOpen ? 'button' : undefined}
						aria-label={canOpen ? `${m.mail_preview_open()}: ${a.file.name}` : undefined}
						onclick={canOpen ? () => open(a.id) : undefined}
					>
						{#if k.type === 'image' && url}
							<img src={url} alt={a.file.name} />
						{:else}
							<Icon icon={Ic} size={24} />
							<span class="apv-ext">{k.ext || m.mail_attach_ext_fallback()}</span>
						{/if}
					</svelte:element>
					{#if a.status === 'encrypting' || a.status === 'uploading' || a.status === 'queued'}
						<Progress class="apv-bar" value={Math.round(a.progress * 100)} aria-label={a.file.name} />
					{/if}
					<div class="apv-info">
						<span class="apv-name">{a.file.name}</span>
						<span class="apv-size"
							>{formatSize(a.file.size)}{#if rows}<span class="apv-state" data-state={a.retrying ? 'retrying' : a.status}
									>{stateLabel(a)}</span
								>{/if}</span
						>
					</div>
					{#if a.status === 'error'}
						<div class="apv-err">{a.error ?? m.mail_attach_upload_failed()}</div>
					{/if}
					{#if rows && failed(a) && (onRetry || onRemove)}
						<span class="apv-acts">
							{#if onRetry && a.failure !== 'refused'}
								<Button variant="neutral" size="sm" class="apv-act" data-retry={a.id} onclick={() => onRetry(a.id)}>
									{m.common_retry()}
								</Button>
							{/if}
							{#if onRemove}
								<Button variant="ghost" size="sm" class="apv-act" onclick={() => onRemove(a.id)}>
									{m.common_remove()}
								</Button>
							{/if}
						</span>
					{:else if onRemove}
						<Button
							variant="ghost"
							size="icon-xs"
							class="apv-rm"
							title={m.common_remove()}
							onclick={(e) => {
								e.stopPropagation();
								onRemove(a.id);
							}}
						>
							<Icon icon={faXmark} size={13} />
						</Button>
					{/if}
				</div>
			{/each}
		</div>
	</div>
{/if}

{#if viewing !== null && previewItems.length > 0}
	<AttachmentViewer items={previewItems} bind:index={() => viewing ?? 0, (v) => (viewing = v)} onClose={() => (viewing = null)} />
{/if}
