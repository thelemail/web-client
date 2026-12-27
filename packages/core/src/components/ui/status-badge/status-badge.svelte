<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import { Badge, type BadgeTone } from '../badge';
	import type { IconName } from '$core/icons/liaison';
	import { fade } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	import { Spinner } from '../spinner';
	import Icon from '$core/components/Icon.svelte';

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
		changed: ['danger', 'passkey']
	} satisfies Record<string, [BadgeTone, IconName?]>;

	let {
		state,
		label,
		reserve,
		class: className,
		...rest
	}: PassThrough<{ reserve?: 'sender' | 'delivery' | 'privacy'; state: keyof typeof variants; label: string }> = $props();

	const enter = $derived(prefersReducedMotion.current ? { duration: 0 } : { duration: 160, delay: 100 });
	const leave = $derived({ duration: prefersReducedMotion.current ? 0 : 100 });
</script>

<span class={cn("ui-verdict", className)} data-reserve={reserve} role="status" aria-atomic="true" {...rest}>
	<span class="sr-only">{label}</span>
	<Badge tone={variants[state][0]} icon={false} status aria-hidden="true">
		{#each [variants[state][1]] as glyph (glyph)}
			<span class="ui-verdict-icon" in:fade={enter} out:fade={leave}>
				{#if glyph}<Icon icon={glyph} size={15} />{:else}<Spinner size={15} />{/if}
			</span>
		{/each}
		{#each [label] as text (text)}
			<span class="ui-verdict-label" in:fade={enter} out:fade={leave}>{text}</span>
		{/each}
	</Badge>
</span>
