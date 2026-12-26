<script lang="ts">
	import { Textarea } from '$core/components/ui/textarea';
	import { m } from '$paraglide/messages.js';
	import { signatures } from '$core/stores/signatures.svelte';
	import { SIGNATURE_IMAGE_ATTR } from '$core/mail/editor/signatureAttrs';
	import { sanitizeSignatureHtml } from '$core/mail/render/sanitizeSignature';

	interface Props {
		value: string;
		placeholder: string;
		previewHtml: string;
		disabled?: boolean;
		onChange: (next: string) => void;
	}

	let { value, placeholder, previewHtml, disabled = false, onChange }: Props = $props();

	let previewEl: HTMLDivElement | undefined = $state();

	$effect(() => {
		const html = previewHtml;
		const el = previewEl;
		if (!el) return;
		el.innerHTML = sanitizeSignatureHtml(html, { keepRemoteImages: true });
		for (const img of Array.from(el.querySelectorAll<HTMLImageElement>(`img[${SIGNATURE_IMAGE_ATTR}]`))) {
			const key = img.getAttribute(SIGNATURE_IMAGE_ATTR);
			if (!key) continue;
			const cached = signatures.objectUrl(key);
			if (cached) {
				img.src = cached;
				continue;
			}
			void signatures
				.ensureObjectUrl(key)
				.then((url) => {
					img.src = url;
				})
				.catch(() => {});
		}
	});
</script>

<Textarea
	class="sig-source"
	aria-label={m.settings_signature_source_aria()}
	spellcheck="false"
	{placeholder}
	{disabled}
	value={value}
	oninput={(e) => onChange((e.currentTarget as HTMLTextAreaElement).value)}
/>
<div class="sig-preview-lbl">{m.settings_signature_preview()}</div>
<div bind:this={previewEl} class="sig-preview"></div>

<style>
	:global(.sig-source.field-input) {
		min-height: 150px;
		font-family: var(--font-mono);
		font-size: 12.5px;
		line-height: 1.6;
	}
	.sig-preview-lbl {
		margin: 12px 0 6px;
		font-size: 11.5px;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--fg-muted);
	}
	.sig-preview {
		min-height: 60px;
		padding: 12px 14px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-control);
		corner-shape: var(--corner-control);
		font-size: 14px;
		line-height: 1.55;
		overflow-x: auto;
	}
	.sig-preview :global(img) {
		max-width: 100%;
		height: auto;
	}
	.sig-preview :global(a) {
		color: var(--link);
		text-decoration: underline;
	}
	.sig-preview :global(p) {
		margin: 0 0 8px;
	}
	.sig-preview :global(p:last-child) {
		margin-bottom: 0;
	}
	.sig-preview :global(table) {
		border-collapse: collapse;
	}
</style>
