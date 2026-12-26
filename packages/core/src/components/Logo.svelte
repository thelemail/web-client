<script lang="ts">
	import { signature } from './brand/artwork';

	let { class: className = '' }: { class?: string } = $props();
</script>

<svg class={['logo', className]} viewBox={signature.viewBox} aria-hidden="true" focusable="false">
	<g transform={signature.offset}>
		{#each signature.symbol as d (d)}<path class="mark" {d} />{/each}
		<path class="type" fill-rule="evenodd" d={signature.wordmark} />
	</g>
</svg>

<style>
	.logo {
		display: block;
		width: auto;
		height: 16px;
	}

	.mark {
		fill: var(--logo-mark);
	}

	.type {
		fill: var(--logo-type);
	}
</style>
