<script lang="ts">
	import { untrack } from 'svelte';
	import { prefersReducedMotion, Tween } from 'svelte/motion';
	import { GATE_ANGLE, settle, swing, swingTiming, type GateStage } from './gate';
	import { LEAVES, PANEL } from './leaves';

	let { stage }: { stage: GateStage } = $props();

	const arch = $props.id();
	const angles = LEAVES.map(() => new Tween(untrack(() => GATE_ANGLE[stage]), { easing: settle }));

	$effect(() => {
		const target = GATE_ANGLE[stage];
		const still = prefersReducedMotion.current;
		untrack(() => {
			angles.forEach((angle, leaf) => {
				void angle.set(target, still ? { duration: 0 } : swingTiming(angle.current, target, leaf));
			});
		});
	});
</script>

<svg class="gate-doors" viewBox="0 0 500 344" aria-hidden="true" focusable="false">
	<clipPath id={arch}><path d="M211 267V227C211 176.46 287 176.46 287 227V267Z" /></clipPath>
	<g clip-path="url(#{arch})">
		{#each LEAVES as leaf, i (leaf.side)}
			<g transform={leaf.place}>
				<path class="gate-panel" d={swing(PANEL, angles[i].current)} />
				<path class="gate-ink" d={swing(leaf.ink, angles[i].current)} />
			</g>
		{/each}
	</g>
</svg>
