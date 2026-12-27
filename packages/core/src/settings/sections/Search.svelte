<script lang="ts">
	import { onMount } from 'svelte';
	import SecHead from '../SecHead.svelte';
	import Row from '../Row.svelte';
	import Card from '../Card.svelte';
	import { Switch } from '$core/components/ui/switch';
	import { Button } from '$core/components/ui/button';
	import ConfirmDialog from '$core/mail/ConfirmDialog.svelte';
	import { searchRuntime } from '$core/search/lazy';
	import { coverageOf, SHOWN_DIMENSIONS, type Gap } from '$core/search/coverage';
	import type { SearchPrefs } from '$core/search/runtime/records';
	import { Dimension } from '$core/search/sqlite/types';
	import { mailSearch } from '$core/stores/search.svelte';
	import { canFinishSearchSetup, finishSearchSetup } from '$core/custody/search-setup';
	import { formatWhenLong } from '$core/mail/data';
	import { m } from '$paraglide/messages.js';
	import { MODEL_DOWNLOAD_BYTES } from '$core/search/model/download';

	let prefs = $state.raw<SearchPrefs | null>(null);
	let confirm = $state<'clear' | 'rebuild' | 'reset' | 'meaning' | null>(null);
	let busy = $state(false);
	let failed = $state<string | null>(null);
	let retried = $state(false);

	onMount(() =>
		searchRuntime.subscribePrefs((p) => {
			prefs = p;
			if (p?.consent === 'saved') mailSearch.warm();
		})
	);

	const fmt = (n: number) => new Intl.NumberFormat().format(n);
	const available = $derived(mailSearch.fullSearch);
	const saved = $derived(prefs?.consent === 'saved' && available);
	const status = $derived(mailSearch.client?.status ?? null);
	const phase = $derived(mailSearch.client?.phase ?? null);
	const ocr = $derived(prefs?.ocr ?? false);
	const shown = $derived(ocr ? SHOWN_DIMENSIONS : SHOWN_DIMENSIONS.filter((d) => d !== Dimension.ocr));
	const coverage = $derived(coverageOf(status, shown, ocr));
	const DIMENSION_LABEL: Record<number, () => string> = {
		[Dimension.metadata]: m.mail_search_dim_metadata,
		[Dimension.body]: m.mail_search_dim_body,
		[Dimension.attachmentMetadata]: m.mail_search_dim_attachment_names,
		[Dimension.attachmentText]: m.mail_search_dim_attachment_text,
		[Dimension.ocr]: m.mail_search_dim_ocr,
		[Dimension.semantic]: m.mail_search_dim_meaning
	};
	const GAP_LABEL: Record<Gap, (p: { count: string }) => string> = {
		waiting: m.mail_search_gap_waiting,
		locked: m.mail_search_gap_locked,
		failed: m.mail_search_gap_failed,
		tooLarge: m.mail_search_gap_too_large,
		unsupported: m.mail_search_gap_unsupported,
		password: m.mail_search_gap_password,
		partial: m.mail_search_gap_partial,
		timeout: m.mail_search_gap_timeout
	};
	const failures = $derived(
		coverage.dimensions.reduce((n, d) => n + (d.gaps.failed ?? 0) + (d.gaps.tooLarge ?? 0) + (d.gaps.locked ?? 0) + (d.gaps.timeout ?? 0), 0)
	);
	const statusLine = $derived.by(() => {
		if (!saved) return m.settings_search_off_status();
		if (phase === 'locked') return m.mail_search_locked_detail();
		if (phase === 'unconverted') return m.mail_search_unconverted_detail();
		if (phase === 'failed') return m.mail_search_unavailable_detail();
		if (!status) return m.mail_search_starting();
		if (status.limited === 'quota') return m.mail_search_quota();
		if (status.limited === 'session') return m.mail_search_session();
		if (!coverage.inventoryDone) return m.mail_search_inventory();
		if (coverage.complete) return m.settings_search_complete();
		return status.paused ? m.mail_search_paused() : m.settings_search_working();
	});

	const cloud = $derived(status?.cloud ?? null);
	const artifacts = $derived(status?.artifacts ?? null);
	const CLOUD_LINE: Record<string, () => string> = {
		locked: m.settings_search_cloud_locked,
		unavailable: m.settings_search_cloud_unavailable,
		stale: m.settings_search_cloud_stale,
		error: m.settings_search_cloud_error
	};
	const cloudLine = $derived.by((): string => {
		if (phase !== 'ready' || cloud === null || cloud === 'off') return m.settings_search_cloud_checking();
		if (cloud !== 'on') return CLOUD_LINE[cloud]();
		if (artifacts?.full) return m.settings_search_cloud_full();
		if (artifacts?.state !== 'ready') return m.settings_search_cloud_listing();
		return m.settings_search_cloud_ready();
	});

	const mb = (bytes: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(bytes / 1_000_000);
	const meaning = $derived(prefs?.semantic ?? false);
	const engine = $derived(status?.semantic ?? null);
	const meaningLine = $derived.by(() => {
		if (!meaning || phase !== 'ready' || !engine) return null;
		switch (engine.state) {
			case 'downloading':
				return m.settings_search_meaning_downloading({ done: mb(engine.loaded), total: mb(engine.total) });
			case 'loading':
				return m.settings_search_meaning_loading();
			case 'waiting':
				return m.settings_search_meaning_waiting();
			case 'unavailable':
				if (engine.reason === 'assets') return m.settings_search_meaning_download_failed();
				if (engine.reason === 'memory') return m.settings_search_meaning_no_memory();
				return m.settings_search_meaning_unsupported();
			default:
				return null;
		}
	});

	const ocrPartial = $derived(coverage.dimensions.find((d) => d.dimension === Dimension.ocr)?.gaps.partial ?? 0);
	let continued = $state(false);

	function continueOcr() {
		void run(async () => {
			await searchRuntime.continueOcr();
			continued = true;
		});
	}

	function toggleMeaning(on: boolean) {
		if (on) confirm = 'meaning';
		else void run(() => searchRuntime.setSemantic(false));
	}

	async function run(work: () => Promise<void>) {
		busy = true;
		failed = null;
		try {
			await work();
		} catch {
			failed = m.settings_search_action_failed();
		} finally {
			busy = false;
		}
	}

	function toggleIndex(on: boolean) {
		if (on) void run(() => searchRuntime.enable());
		else confirm = 'clear';
	}

	const CONFIRM: Record<NonNullable<typeof confirm>, { title: () => string; sub: () => string; action: () => string }> = {
		clear: { title: m.settings_search_clear_confirm_title, sub: m.settings_search_clear_confirm_body, action: m.settings_search_clear_action },
		reset: { title: m.settings_search_cloud_reset_confirm_title, sub: m.settings_search_cloud_reset_confirm_body, action: m.settings_search_cloud_reset_action },
		rebuild: { title: m.settings_search_rebuild_confirm_title, sub: m.settings_search_rebuild_confirm_body, action: m.settings_search_rebuild_action },
		meaning: {
			title: m.settings_search_meaning_confirm_title,
			sub: () => m.settings_search_meaning_confirm_body({ size: mb(MODEL_DOWNLOAD_BYTES) }),
			action: m.settings_search_meaning_confirm_action
		}
	};

	async function confirmed() {
		const which = confirm;
		await run(async () => {
			if (which === 'clear') await searchRuntime.clear();
			else if (which === 'rebuild') await searchRuntime.rebuild();
			else if (which === 'reset') await searchRuntime.resetCloud();
			else if (which === 'meaning') await searchRuntime.setSemantic(true);
			mailSearch.refresh();
		});
		confirm = null;
	}
</script>

<SecHead desc={m.settings_search_desc()} />

<Card title={m.settings_search_device_title()}>
	<Row
		id="search-index"
		t={m.settings_search_index()}
		d={!available ? m.settings_search_index_unavailable_desc() : saved ? m.settings_search_index_on_desc() : m.settings_search_index_off_desc()}
	>
		{#snippet children(row)}
			<Switch
				bind:checked={() => saved, toggleIndex}
				disabled={busy || prefs === null || !available}
				aria-labelledby={row.labelId}
				aria-describedby={row.descId}
			/>
		{/snippet}
	</Row>
	<div class="setrow col" role="status" aria-live="polite">
		<div class="info">
			<div class="t">{statusLine}</div>
			{#if phase === 'unconverted' && canFinishSearchSetup()}
				<Button variant="tonal" size="sm" onclick={finishSearchSetup}>{m.mail_search_unconverted_action()}</Button>
			{/if}
			{#if saved && status}
				<ul class="srch-cov-list">
					{#each coverage.dimensions.filter((d) => DIMENSION_LABEL[d.dimension] && shown.includes(d.dimension)) as d (d.dimension)}
						<li>
							<span>{m.mail_search_coverage({ what: DIMENSION_LABEL[d.dimension](), done: fmt(d.done), total: fmt(d.total) })}</span>
							{#each Object.entries(d.gaps) as [gap, n] (gap)}
								{#if n}<span class="d">{GAP_LABEL[gap as Gap]({ count: fmt(n) })}</span>{/if}
							{/each}
						</li>
					{/each}
					{#if coverage.syncedAt}
						<li class="d">{m.mail_search_synced_through({ when: formatWhenLong(new Date(coverage.syncedAt)) })}</li>
					{/if}
				</ul>
			{/if}
		</div>
	</div>
	{#if saved}
		<Row id="search-meaning" t={m.settings_search_meaning()} d={meaning ? m.settings_search_meaning_on_desc() : m.settings_search_meaning_off_desc()}>
			{#snippet children(row)}
				<Switch
					bind:checked={() => meaning, toggleMeaning}
					disabled={busy || prefs === null}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
		{#if meaningLine}
			<div class="setrow col" role="status" aria-live="polite">
				<div class="info">
					<div class="t">{meaningLine}</div>
				</div>
			</div>
		{/if}
		<Row id="search-ocr" t={m.settings_search_ocr()} d={ocr ? m.settings_search_ocr_on_desc() : m.settings_search_ocr_off_desc()}>
			{#snippet children(row)}
				<Switch
					bind:checked={() => ocr, (v) => void run(() => searchRuntime.setOcr(v))}
					disabled={busy || prefs === null}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
		{#if ocr && (ocrPartial > 0 || continued)}
			<Row
				t={m.settings_search_ocr_continue()}
				d={continued && ocrPartial === 0 ? m.settings_search_ocr_continue_started() : m.settings_search_ocr_continue_desc({ count: fmt(ocrPartial) })}
			>
				<Button size="sm" variant="tonal" disabled={busy || ocrPartial === 0 || phase !== 'ready'} onclick={continueOcr}>{m.settings_search_ocr_continue_action()}</Button>
			</Row>
		{/if}
		<Row t={m.settings_search_pause()} d={m.settings_search_pause_desc()}>
			{#snippet children(row)}
				<Switch
					bind:checked={() => prefs?.paused ?? false, (v) => void run(() => searchRuntime.setPaused(v))}
					disabled={busy}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
		<Row t={m.settings_search_retry()} d={retried ? m.settings_search_retry_started() : m.settings_search_retry_desc({ count: fmt(failures) })}>
			<Button
				size="sm"
				disabled={busy || (failures === 0 && engine?.state !== 'unavailable') || phase !== 'ready'}
				onclick={() =>
					void run(async () => {
						await searchRuntime.retryFailed();
						retried = true;
					})}>{m.settings_search_retry_action()}</Button
			>
		</Row>
		<Row id="search-rebuild" t={m.settings_search_rebuild()} d={m.settings_search_rebuild_desc()}>
			<Button size="sm" disabled={busy} onclick={() => (confirm = 'rebuild')}>{m.settings_search_rebuild_action()}</Button>
		</Row>
		<Row id="search-clear" t={m.settings_search_clear()} d={m.settings_search_clear_desc()}>
			<Button size="sm" variant="danger" disabled={busy} onclick={() => (confirm = 'clear')}>{m.settings_search_clear_action()}</Button>
		</Row>
	{/if}
	{#if failed}
		<p class="srch-err" role="alert">{failed}</p>
	{/if}
</Card>

{#if saved}
	<Card title={m.settings_search_cloud_title()}>
		<div class="setrow col" role="status" aria-live="polite">
			<div class="info">
				<div class="d">{m.settings_search_cloud_desc()}</div>
				<div class="t">{cloudLine}</div>
				{#if cloud === 'on' && artifacts}
					<ul class="srch-cov-list">
						{#if artifacts.hydrated}<li>{m.settings_search_cloud_hydrated({ count: fmt(artifacts.hydrated) })}</li>{/if}
						{#if artifacts.due}<li>{m.settings_search_cloud_due({ count: fmt(artifacts.due) })}</li>{/if}
						{#if artifacts.localOnly}<li class="d">{m.settings_search_cloud_local({ count: fmt(artifacts.localOnly) })}</li>{/if}
					</ul>
				{/if}
			</div>
		</div>
		<Row id="search-cloud" t={m.settings_search_cloud_reset()} d={m.settings_search_cloud_reset_desc()}>
			<Button size="sm" variant="danger" disabled={busy || phase !== 'ready' || cloud === 'unavailable'} onclick={() => (confirm = 'reset')}>
				{m.settings_search_cloud_reset_action()}
			</Button>
		</Row>
	</Card>

	<Card title={m.settings_search_history_title()}>
		<Row id="search-history" t={m.settings_search_history()} d={m.settings_search_history_desc()}>
			{#snippet children(row)}
				<Switch
					bind:checked={() => prefs?.history ?? false, (v) => void run(() => searchRuntime.setHistory(v))}
					disabled={busy}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
	</Card>
{/if}

{#if confirm}
	{@const sub = CONFIRM[confirm].sub()}
	<ConfirmDialog
		title={CONFIRM[confirm].title()}
		tone={confirm === 'rebuild' || confirm === 'meaning' ? 'neutral' : 'danger'}
		confirmLabel={CONFIRM[confirm].action()}
		{busy}
		onConfirm={confirmed}
		onClose={() => (confirm = null)}
	>
		{#snippet body()}
			<p class="dialog-p">{sub}</p>
		{/snippet}
	</ConfirmDialog>
{/if}
