<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';

	interface Props {
		id: string;
		settled: boolean;
		held?: boolean;
		children: Snippet;
	}

	const SETTLE = { duration: 245, easing: 'cubic-bezier(.24, .62, .23, 1)' };
	const SETTLE_LIMIT_PX = 150;

	let { id, settled, held = $bindable(false), children }: Props = $props();

	let stage = $state<HTMLDivElement>();
	let hold = $state<number | null>(null);
	let current = untrack(() => id);
	let settling: Animation | undefined;

	$effect.pre(() => {
		const next = id;
		untrack(() => {
			if (next === current) return;
			current = next;
			const scroller = stage?.closest<HTMLElement>('.reader-scroll');
			if (!stage || !scroller) return;
			hold = Math.min(stage.offsetHeight, scroller.clientHeight);
			held = true;
			settling?.cancel();
			scroller.scrollTop = 0;
		});
	});

	async function release() {
		if (!stage) return;
		const opened = current;
		const from = stage.offsetHeight;
		hold = null;
		held = false;
		await tick();
		if (!stage || opened !== current || prefersReducedMotion.current) return;
		const to = stage.offsetHeight;
		const scrolled = (stage.closest('.reader-scroll')?.scrollTop ?? 0) > 0;
		if (from === to || scrolled || Math.abs(to - from) > SETTLE_LIMIT_PX) return;
		settling = stage.animate(
			[
				{ height: `${from}px`, overflow: 'clip' },
				{ height: `${to}px`, overflow: 'clip' }
			],
			SETTLE
		);
	}

	$effect(() => {
		if (settled && hold !== null) void untrack(release);
	});
</script>

<div class="reader-stage" style:--hold={hold === null ? undefined : `${hold}px`} bind:this={stage}>
	{#key id}
		{@render children()}
	{/key}
</div>

<style>
	.reader-stage {
		display: flow-root;
		min-height: var(--hold, 0);
	}
</style>
