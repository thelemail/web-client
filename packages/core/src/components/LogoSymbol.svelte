<script lang="ts">
	import { symbol } from './brand/artwork';

	let { size = 24, class: className }: { size?: number; class?: string } = $props();
</script>

<svg class={['logo-symbol', className]} width={size} height={size} viewBox={symbol.viewBox} aria-hidden="true" focusable="false">
	<g transform={symbol.offset}>
		{#each symbol.paths as d (d)}<path {d} />{/each}
	</g>
</svg>

<style>
	.logo-symbol {
		display: block;
		flex: 0 0 auto;
		fill: var(--logo-mark);
	}
</style>
