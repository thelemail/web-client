<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import {
		faBadgeCheck,
		faCheck,
		faChevronRight,
		faCircleCheck,
		faCircleDashed,
		faKey,
		faLock,
		faMinus,
		faShieldCheck,
		faShieldExclamation,
		faXmark
	} from '@fortawesome/pro-regular-svg-icons';
	import { portal } from '$core/actions/portal';
	import TrustCheckDialog from './TrustCheckDialog.svelte';
	import { deriveTrust, type MessageTrust, type TrustCheck, type TrustTier } from './trust';

	interface Props {
		trust: MessageTrust;
		variant?: 'chip' | 'icon' | 'static';
		onConfirmKeyChange?: () => void | Promise<void>;
	}

	let { trust: source, variant = 'icon', onConfirmKeyChange }: Props = $props();

	const trust = $derived(source.facts ? deriveTrust(source.facts) : source);

	const MARKS = {
		official: faBadgeCheck,
		verified: faShieldCheck,
		encrypted: faLock,
		delegated: faBadgeCheck,
		authenticated: faCircleCheck,
		none: faCircleDashed,
		attention: faKey,
		failed: faShieldExclamation
	} satisfies Record<TrustTier, unknown>;

	const Mark = $derived(MARKS[trust.tier]);

	let open = $state(false);
	let detail = $state<TrustCheck | null>(null);
	let busy = $state(false);
	let anchor: HTMLButtonElement | undefined = $state();
	let panel: HTMLDivElement | undefined = $state();
	let pos = $state({ left: -9999, top: -9999, ready: false });

	function place() {
		if (!anchor || !panel) return;
		const rect = anchor.getBoundingClientRect();
		const w = panel.offsetWidth;
		const h = panel.offsetHeight;
		const gap = 8;
		let left = rect.left;
		if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
		if (left < 12) left = 12;
		let top = rect.bottom + gap;
		if (top + h > window.innerHeight - 12) top = Math.max(12, rect.top - gap - h);
		pos = { left, top, ready: true };
	}

	$effect(() => {
		if (!open) {
			pos = { left: -9999, top: -9999, ready: false };
			detail = null;
			return;
		}
		void trust;
		place();
	});

	function toggle() {
		open = !open;
	}

	async function confirm() {
		if (!onConfirmKeyChange || busy) return;
		busy = true;
		try {
			await onConfirmKeyChange();
			open = false;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && open) open = false;
	}}
	onresize={() => open && place()}
/>

{#if variant === 'static'}
	<span class="tmark" data-tier={trust.tier} data-variant="icon" title={trust.label}>
		<Icon icon={Mark} size={13} />
	</span>
{:else}
	<button
		class="tmark"
		data-tier={trust.tier}
		data-variant={variant}
		bind:this={anchor}
		aria-expanded={open}
		aria-label={trust.label}
		onclick={(e) => {
			e.stopPropagation();
			toggle();
		}}
	>
		<Icon icon={Mark} size={variant === 'chip' ? 12 : 13} />
		{#if variant === 'chip'}<span class="tmark-label">{trust.label}</span>{/if}
	</button>
{/if}

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="tpop-scrim" use:portal onclick={() => (open = false)}></div>
	<div
		class="tpop"
		data-tier={trust.tier}
		use:portal
		bind:this={panel}
		role="dialog"
		aria-label={trust.headline}
		style:--tip-left="{pos.left}px"
		style:--tip-top="{pos.top}px"
		class:positioned={pos.ready}
	>
		<div class="tpop-h">
			<span class="tpop-mark"><Icon icon={Mark} size={15} /></span>
			<span class="tpop-title">{trust.headline}</span>
		</div>
		<ul class="tpop-checks">
			{#each trust.checks as check (check.id)}
				<li data-state={check.state}>
					<button class="tpop-row" onclick={() => (detail = check)}>
						<span class="tpop-glyph">
							{#if check.state === 'pass'}
								<Icon icon={faCheck} size={13} />
							{:else if check.state === 'fail'}
								<Icon icon={faXmark} size={13} />
							{:else}
								<Icon icon={faMinus} size={13} />
							{/if}
						</span>
						<span class="tpop-txt">{check.label}</span>
						<Icon icon={faChevronRight} size={13} class="tpop-chev" />
					</button>
				</li>
			{/each}
		</ul>
		{#if trust.footnote}
			<p class="tpop-foot">{trust.footnote}</p>
		{/if}
		{#if trust.action === 'confirm_key_change' && onConfirmKeyChange}
			<Button
				variant="caution"
				size="sm"
				block
				class="tpop-act"
				{busy}
				busyLabel={m.mail_trust_confirming()}
				onclick={confirm}
			>
				{m.mail_trust_accept_key()}
			</Button>
		{/if}
	</div>
{/if}

{#if detail}
	<TrustCheckDialog check={detail} onClose={() => (detail = null)} />
{/if}

<style>
	.tmark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		border: 1px solid transparent;
		background: transparent;
		font: inherit;
		cursor: pointer;
		padding: 0;
		transition:
			background var(--dur-fast) var(--ease),
			border-color var(--dur-fast) var(--ease);
	}

	.tmark[data-variant='icon'] {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		vertical-align: middle;
		margin-left: 6px;
		flex: 0 0 auto;
	}

	.tmark[data-variant='chip'] {
		font: 560 12.5px/18px var(--font-sans);
		min-height: var(--status-h);
		overflow-wrap: anywhere;
		padding: 4px 8px;
		border-radius: var(--radius-control);
		corner-shape: var(--corner-control);
	}

	.tmark :global(svg) {
		flex: 0 0 auto;
	}

	@media (min-width: 641px) {
		@container msghead (max-width: 470px) {
			.tmark[data-variant='chip'] {
				width: 18px;
				min-height: 18px;
				height: 18px;
				padding: 0;
				border-radius: 50%;
			}

			.tmark-label {
				display: none;
			}
		}
	}

	.tmark[data-tier='official'] {
		background: var(--brass-100);
		color: var(--brass-700);
		border-color: color-mix(in oklab, var(--brass-600) 42%, transparent);
	}
	.tmark[data-tier='verified'] {
		background: var(--success-100);
		color: var(--success-700);
	}
	.tmark[data-tier='encrypted'] {
		background: var(--success-100);
		color: var(--success-700);
		border-color: color-mix(in oklab, var(--success-500) 22%, transparent);
	}
	.tmark[data-tier='delegated'] {
		background: var(--success-100);
		color: var(--success-700);
		border-color: color-mix(in oklab, var(--success-500) 30%, transparent);
	}
	.tmark[data-tier='authenticated'] {
		color: var(--success-700);
		border-color: color-mix(in oklab, var(--success-500) 38%, transparent);
	}
	.tmark[data-tier='none'] {
		color: var(--fg-faint);
		border-color: var(--border);
	}
	.tmark[data-tier='attention'] {
		background: var(--warning-100);
		color: var(--warning-700);
		border-color: color-mix(in oklab, var(--warning-500) 26%, transparent);
	}
	.tmark[data-tier='failed'] {
		background: var(--danger-100);
		color: var(--danger-700);
		border-color: color-mix(in oklab, var(--danger-500) 26%, transparent);
	}

	button.tmark:hover {
		border-color: color-mix(in oklab, currentColor 45%, transparent);
	}
	button.tmark:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: 2px;
	}

	.tpop-scrim {
		position: fixed;
		inset: 0;
		z-index: 80;
	}

	.tpop.positioned { visibility: visible; }
	.tpop {
		left: var(--tip-left);
		top: var(--tip-top);
		visibility: hidden;
		position: fixed;
		z-index: 81;
		width: 320px;
		max-width: calc(100vw - 24px);
		max-height: calc(100dvh - 24px);
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--surface);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-menu);
		corner-shape: var(--corner-control);
		box-shadow: var(--shadow-lg);
		padding: 14px 16px 15px;
		color: var(--fg);
	}

	.tpop-h {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 11px;
	}

	.tpop-mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		flex: 0 0 auto;
	}
	.tpop[data-tier='official'] .tpop-mark {
		background: var(--brass-700);
		color: var(--primary-fg);
	}
	.tpop[data-tier='verified'] .tpop-mark {
		background: var(--success-700);
		color: var(--primary-fg);
	}
	.tpop[data-tier='encrypted'] .tpop-mark {
		background: var(--success-100);
		color: var(--success-700);
	}
	.tpop[data-tier='authenticated'] .tpop-mark {
		color: var(--success-700);
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--success-500) 38%, transparent);
	}
	.tpop[data-tier='none'] .tpop-mark {
		color: var(--fg-faint);
		box-shadow: inset 0 0 0 1px var(--border);
	}
	.tpop[data-tier='attention'] .tpop-mark {
		background: var(--warning-100);
		color: var(--warning-700);
	}
	.tpop[data-tier='failed'] .tpop-mark {
		background: var(--danger-100);
		color: var(--danger-700);
	}

	.tpop-title {
		font-size: 14px;
		font-weight: 600;
		letter-spacing: var(--track-snug);
		color: var(--fg-strong);
		line-height: 1.25;
	}

	.tpop-checks {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.tpop-checks li[data-state='pass'] {
		color: var(--fg);
	}
	.tpop-checks li[data-state='absent'] {
		color: var(--fg-muted);
	}
	.tpop-checks li[data-state='fail'] {
		color: var(--danger-700);
	}

	.tpop-row {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		width: 100%;
		padding: 4px 6px;
		margin: 0 -6px;
		border: none;
		border-radius: var(--radius-control-compact);
		corner-shape: var(--corner-control);
		background: none;
		color: inherit;
		font: inherit;
		font-size: 12.5px;
		line-height: 1.35;
		text-align: left;
		cursor: pointer;
	}
	.tpop-row:hover,
	.tpop-row:focus-visible {
		background: var(--surface-muted);
		outline: none;
	}

	.tpop-glyph {
		flex: 0 0 auto;
		display: flex;
		margin-top: 1px;
	}

	.tpop-txt {
		flex: 1 1 auto;
		min-width: 0;
	}

	.tpop-row :global(.tpop-chev) {
		flex: 0 0 auto;
		margin-top: 1px;
		color: var(--fg-faint);
		opacity: 0;
		transition: opacity var(--dur-fast) var(--ease);
	}
	.tpop-row:hover :global(.tpop-chev),
	.tpop-row:focus-visible :global(.tpop-chev) {
		opacity: 1;
	}

	.tpop-foot {
		margin: 11px 0 0;
		font-family: var(--font-mono);
		font-size: 11px;
		line-height: 1.45;
		color: var(--fg-faint);
	}

	.tpop :global(.tpop-act) {
		margin-top: 12px;
	}

</style>
