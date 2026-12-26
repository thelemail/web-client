<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { faArrowsRotate, faCircleExclamation } from '@fortawesome/pro-regular-svg-icons';
	import { Alert } from '$core/components/ui/alert';
	import { Skeleton } from '$core/components/ui/skeleton';
	import { Button } from '$core/components/ui/button';
	import { delayed } from '$core/async/delayed.svelte';
	import { m } from '$paraglide/messages.js';

	interface Props {
		kind: 'loading' | 'error';
		label: string;
		rows?: number;
		retrying?: boolean;
		onRetry?: () => void;
		skeleton?: Snippet;
		class?: string;
	}

	let { kind, label, rows = 2, retrying = false, onRetry, skeleton, class: klass = '' }: Props = $props();

	const shown = delayed(() => kind === 'loading', { minVisible: 0 });
</script>

{#if kind === 'error'}
	<Alert tone="danger" class={klass}>
		{#snippet icon()}<Icon icon={faCircleExclamation} size={16} />{/snippet}
		{label}
		{#snippet action()}
			{#if onRetry}
				<Button variant="neutral" size="sm" busy={retrying} onclick={onRetry}>
					<Icon icon={faArrowsRotate} />{m.common_retry()}
				</Button>
			{/if}
		{/snippet}
	</Alert>
{:else}
	<div class="load-skel {klass}" aria-busy="true">
		<span class="sr-only">{label}</span>
		{#if shown.visible}
			{#if skeleton}
				{@render skeleton()}
			{:else}
				{#each Array.from({ length: rows }, (_, i) => i) as i (i)}
					<div class="load-row" aria-hidden="true">
						<Skeleton width="min(44%, 200px)" height={11} />
						<Skeleton width="min(72%, 320px)" height={8} />
					</div>
				{/each}
			{/if}
		{/if}
	</div>
{/if}

<style>
	.load-row {
		display: grid;
		gap: 9px;
		padding: 14px 16px;
	}
</style>
