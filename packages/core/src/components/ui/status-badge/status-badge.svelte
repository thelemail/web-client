<script lang="ts" module>
	import type { IconName } from '$core/icons/liaison';
	import type { BadgeTone } from '../badge';

	const variants = {
		checking: ['info'],
		queued: ['neutral', 'scheduled'],
		scheduled: ['info', 'scheduled'],
		verified: ['success', 'secure'],
		sent: ['success', 'check'],
		unverified: ['warning', 'warning'],
		failed: ['danger', 'error'],
		unavailable: ['neutral', 'info'],
		encrypted: ['brand', 'secure'],
		external: ['warning', 'external'],
		changed: ['danger', 'passkey'],
		'trust-official': ['caution', 'verified', 'edge'],
		'trust-verified': ['success', 'privacy'],
		'trust-encrypted': ['success', 'secure'],
		'trust-delegated': ['success', 'verified'],
		'trust-authenticated': ['success', 'selected', 'outline'],
		'trust-none': ['warning', 'warning'],
		'trust-attention': ['warning', 'passkey'],
		'trust-failed': ['danger', 'spam']
	} satisfies Record<string, [BadgeTone, IconName?, ('edge' | 'outline')?]>;

	export type StatusBadgeState = keyof typeof variants;
</script>

<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { Badge } from '../badge';
	import { fade } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	import { Spinner } from '../spinner';
	import Icon from '$core/components/Icon.svelte';

	let {
		state,
		label,
		reserve,
		widest,
		class: className,
		...rest
	}: PassThrough<{
		reserve?: 'sender' | 'delivery' | 'privacy';
		state: StatusBadgeState;
		label: string;
		widest?: string;
	}> = $props();

	const look = $derived<[BadgeTone, IconName?, ('edge' | 'outline')?]>(variants[state]);
	const enter = $derived(prefersReducedMotion.current ? { duration: 0 } : { duration: 160, delay: 100 });
	const leave = $derived({ duration: prefersReducedMotion.current ? 0 : 100 });
</script>

<span class={cn('ui-verdict', className)} data-reserve={reserve} role="status" aria-atomic="true" {...rest}>
	<span class="sr-only">{label}</span>
	<Badge tone={look[0]} icon={false} status data-look={look[2]} aria-hidden="true">
		{#each [{ glyph: look[1], tone: look[0] }] as mark (mark.glyph)}
			<span class="ui-verdict-icon" data-tone={mark.tone} in:fade={enter} out:fade={leave}>
				{#if mark.glyph}<Icon icon={mark.glyph} size={15} />{:else}<Spinner size={15} />{/if}
			</span>
		{/each}
		{#each [label] as text (text)}
			<span class="ui-verdict-label" in:fade={enter} out:fade={leave}>{text}</span>
		{/each}
		{#if widest}<span class="ui-verdict-size">{widest}</span>{/if}
	</Badge>
</span>
