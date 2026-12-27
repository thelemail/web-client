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
		state: kind,
		label,
		reserve,
		fit,
		class: className,
		...rest
	}: PassThrough<{
		reserve?: 'sender' | 'delivery' | 'privacy';
		state: StatusBadgeState;
		label: string;
		fit?: string[];
	}> = $props();

	const look = $derived<[BadgeTone, IconName?, ('edge' | 'outline')?]>(variants[kind]);
	const enter = $derived(prefersReducedMotion.current ? { duration: 0 } : { duration: 160, delay: 100 });
	const leave = $derived({ duration: prefersReducedMotion.current ? 0 : 100 });

	const sizes = $state<Partial<Record<StatusBadgeState, ResizeObserverSize[]>>>({});
	let width = $state<number>();
	$effect(() => {
		const measured = sizes[kind]?.[0]?.inlineSize;
		if (measured) width = measured;
	});
</script>

<span
	class={cn('ui-verdict', className)}
	data-reserve={reserve}
	data-fit={fit ? '' : undefined}
	role="status"
	aria-atomic="true"
	{...rest}
>
	<span class="sr-only">{label}</span>
	<Badge
		tone={look[0]}
		icon={false}
		status
		data-look={look[2]}
		aria-hidden="true"
		style={fit && width ? `--verdict-fit: ${width}px` : undefined}
	>
		{#each [{ kind, label, glyph: look[1], tone: look[0], fit: fit ?? [] }] as mark (mark.kind)}
			<span
				class="ui-verdict-content"
				data-tone={mark.tone}
				bind:borderBoxSize={sizes[mark.kind]}
				in:fade={enter}
				out:fade={leave}
			>
				<span class="ui-verdict-icon">
					{#if mark.glyph}<Icon icon={mark.glyph} size={15} />{:else}<Spinner size={15} />{/if}
				</span>
				{#each [mark.label] as text (text)}
					<span class="ui-verdict-label" in:fade={enter} out:fade={leave}>{text}</span>
				{/each}
				{#each mark.fit as text (text)}
					<span class="ui-verdict-size">{text}</span>
				{/each}
			</span>
		{/each}
	</Badge>
</span>
