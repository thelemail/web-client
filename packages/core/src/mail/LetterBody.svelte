<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { fade } from 'svelte/transition';
	import BodyPending from './BodyPending.svelte';
	import EmailBody from './EmailBody.svelte';

	interface Props {
		srcDoc: string | null | undefined;
		waiting: boolean;
		label?: string;
		staged?: boolean;
		onReveal?: () => void;
	}

	const SETTLE = { duration: 245, easing: 'cubic-bezier(.24, .62, .23, 1)' };
	const SETTLE_LIMIT_PX = 150;

	let { srcDoc, waiting, label, staged = false, onReveal }: Props = $props();

	const steady = untrack(() => staged || !!srcDoc);
	let box = $state<HTMLDivElement>();
	let shown = $state(false);
	let waited = $state(false);
	const leave = $derived({ duration: prefersReducedMotion.current ? 0 : 147 });

	async function reveal() {
		if (shown || !box) return;
		const from = box.offsetHeight;
		waited = waiting;
		shown = true;
		onReveal?.();
		await tick();
		if (steady || !box || prefersReducedMotion.current) return;
		const to = box.offsetHeight;
		if (from === to || Math.abs(to - from) > SETTLE_LIMIT_PX) return;
		box.animate(
			[
				{ height: `${from}px`, overflow: 'clip' },
				{ height: `${to}px`, overflow: 'clip' }
			],
			SETTLE
		);
	}
</script>

<div class="letter-size">
	<div class="letter" class:shown class:waited class:steady={steady && !waiting} bind:this={box} aria-busy={!shown}>
		{#if srcDoc}
			<div class="letter-text" inert={!shown}>
				<EmailBody {srcDoc} onFit={reveal} />
			</div>
		{/if}
		{#if waiting && !shown}
			<div class="letter-wait" out:fade={leave}><BodyPending {label} /></div>
		{/if}
	</div>
</div>

<style>
	.letter-size { container: letter / inline-size; }
	.letter { position: relative; min-height: 132px; }
	.letter:is(.shown, .steady) { min-height: 0; }
	.letter-text { position: absolute; inset: 0 0 auto; opacity: 0; }
	.shown > .letter-text { position: static; opacity: 1; }
	.shown > .letter-wait { position: absolute; inset: 0 0 auto; pointer-events: none; }

	@container letter (max-width: 550px) {
		.letter:not(.shown, .steady) { min-height: 158px; }
	}
	@media (prefers-reduced-motion: no-preference) {
		.shown > .letter-text { transition: opacity 150ms var(--ease); }
		.shown.waited > .letter-text { transition: opacity 205ms var(--ease) 38ms; }
	}
</style>
