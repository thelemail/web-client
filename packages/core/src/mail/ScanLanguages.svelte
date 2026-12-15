<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import * as Popover from '$core/components/ui/popover';
	import { Button } from '$core/components/ui/button';
	import { Checkbox } from '$core/components/ui/checkbox';
	import Icon from '$core/components/Icon.svelte';
	import { faLanguage } from '@fortawesome/pro-regular-svg-icons';
	import { searchRuntime } from '$core/search/lazy';
	import { OCR_LANGS } from '$core/search/extract/epochs';
	import type { OcrScan } from '$core/search/sync/store';
	import { Latest } from '$core/async/latest';
	import { Coverage } from '$core/search/sqlite/types';

	interface Props {
		sourceId: string;
		attachmentId: string;
	}

	let { sourceId, attachmentId }: Props = $props();

	const NAMES: Record<(typeof OCR_LANGS)[number], string> = {
		eng: 'English',
		por: 'Português',
		rus: 'Русский',
		fra: 'Français',
		deu: 'Deutsch'
	};
	const TAGS: Record<(typeof OCR_LANGS)[number], string> = { eng: 'en', por: 'pt', rus: 'ru', fra: 'fr', deu: 'de' };

	let scan = $state.raw<OcrScan | null>(null);
	let chosen = $state<Record<string, boolean>>({});
	let open = $state(false);
	let busy = $state(false);
	let note = $state<{ tone: 'ok' | 'bad'; text: string } | null>(null);
	const latest = new Latest();

	function pick(langs: string | null) {
		const on = new Set(langs ? langs.split('+') : OCR_LANGS);
		chosen = Object.fromEntries(OCR_LANGS.map((l) => [l, on.has(l)]));
	}

	$effect(() => {
		const source = sourceId;
		const attachment = attachmentId;
		const token = latest.begin();
		scan = null;
		open = false;
		note = null;
		searchRuntime
			.ocrScan(source, attachment)
			.then((s) => {
				if (!latest.isCurrent(token)) return;
				scan = s;
				pick(s?.langs ?? null);
			})
			.catch(() => {
				if (latest.isCurrent(token)) scan = null;
			});
		return () => latest.invalidate();
	});

	const selected = $derived(OCR_LANGS.filter((l) => chosen[l]));
	const current = $derived(scan?.langs ?? OCR_LANGS.join('+'));
	const wanted = $derived(selected.join('+'));
	const changed = $derived(selected.length > 0 && wanted !== current);

	async function readAgain() {
		busy = true;
		note = null;
		const token = latest.begin();
		try {
			const langs = selected.length === OCR_LANGS.length ? null : wanted;
			const ok = await searchRuntime.narrowOcr(sourceId, attachmentId, langs);
			if (!latest.isCurrent(token)) return;
			if (ok) {
				scan = { state: Coverage.pending, langs };
				note = { tone: 'ok', text: m.mail_scan_languages_started() };
			} else {
				note = { tone: 'bad', text: m.mail_scan_languages_gone() };
			}
		} catch {
			if (latest.isCurrent(token)) note = { tone: 'bad', text: m.mail_scan_languages_failed() };
		} finally {
			busy = false;
		}
	}
</script>

{#if scan}
	<Popover.Root
		bind:open
		onOpenChange={(v) => {
			if (v) {
				pick(scan?.langs ?? null);
				note = null;
			}
		}}
	>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="icon-sm" tooltip={m.mail_scan_languages()}>
					<Icon icon={faLanguage} size={17} />
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content class="scan-langs" align="end" aria-label={m.mail_scan_languages()} portalProps={{ disabled: true }}>
			<p class="popover-label">{m.mail_scan_languages_title()}</p>
			<p class="sl-desc">{m.mail_scan_languages_desc()}</p>
			<div class="sl-list" role="group" aria-label={m.mail_scan_languages_title()}>
				{#each OCR_LANGS as lang (lang)}
					<label class="sl-row" lang={TAGS[lang]}>
						<Checkbox bind:checked={chosen[lang]} disabled={busy} />
						<span>{NAMES[lang]}</span>
					</label>
				{/each}
			</div>
			<p class="sl-note" data-tone={note?.tone ?? (selected.length === 0 ? 'bad' : 'hint')} role={note?.tone === 'bad' ? 'alert' : 'status'}>
				{note?.text ?? (selected.length === 0 ? m.mail_scan_languages_pick() : '')}
			</p>
			<Button variant="primary" size="sm" block disabled={!changed} {busy} busyLabel={m.mail_scan_languages_busy()} onclick={readAgain}>
				{m.mail_scan_languages_action()}
			</Button>
		</Popover.Content>
	</Popover.Root>
{/if}

<style>
	:global(.popover.scan-langs) {
		--popover-w: 260px;
	}
	.sl-desc {
		margin: 0 0 10px;
		color: var(--fg-muted);
		font-size: 13px;
		line-height: 1.4;
	}
	.sl-list {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.sl-row {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 32px;
		font-size: 14px;
		cursor: pointer;
	}
	.sl-row span {
		flex: 1;
		min-width: 0;
	}
	.sl-note {
		min-height: calc(2 * 1.4 * 12px);
		margin: 6px 0 8px;
		color: var(--fg-muted);
		font-size: 12px;
		line-height: 1.4;
	}
	.sl-note[data-tone='bad'] {
		color: var(--danger-700);
	}
	.sl-note[data-tone='ok'] {
		color: var(--success-700);
	}
</style>
