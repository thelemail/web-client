<script lang="ts">
	import { Badge } from '$core/components/ui/badge';

	let { label }: { label?: string } = $props();
	const marks = ['greeting', 'first', 'second', 'third', 'closing', 'name'];
</script>

<div class="bp" aria-busy="true">
	{#if label}<Badge tone="info" role="status" pending>{label}</Badge>{/if}
	<div class="bp-lines" class:labelled={!!label} aria-hidden="true">
		{#each marks as mark (mark)}
			<div class="bp-mark" data-mark={mark}><i></i></div>
		{/each}
	</div>
</div>

<style>
	.bp { container: letter-wait / inline-size; }
	.bp-lines { max-width: 620px; }
	.bp-lines.labelled { margin-block-start: var(--space-5); }
	.bp-mark { display: flex; align-items: center; height: 26px; }
	.bp-mark i {
		display: block;
		width: 100%;
		height: 12px;
		overflow: hidden;
		border-radius: 4px;
		background: color-mix(in srgb, var(--fg-muted) 13.5%, var(--bg));
	}
	[data-mark='greeting'] { width: min(77px, 25%); margin-block-end: 14px; }
	[data-mark='first'] { width: 90%; }
	[data-mark='second'], [data-mark='third'] { display: none; }
	[data-mark='closing'] { width: min(176px, 54%); margin-block-start: 14px; }
	[data-mark='name'] { width: min(53px, 21%); }

	@container letter-wait (max-width: 550px) {
		[data-mark='first'] { width: 94%; }
		[data-mark='second'] { display: flex; width: 62%; }
	}
	@container letter-wait (max-width: 290px) {
		[data-mark='second'] { width: 86%; }
		[data-mark='third'] { display: flex; width: 37%; }
	}

	@media (prefers-reduced-motion: no-preference) {
		.bp { animation: letter-wait-in 185ms var(--ease) backwards; }
		.bp-mark i::after {
			content: '';
			display: block;
			height: 100%;
			background: linear-gradient(103deg, transparent 11%, var(--bg) 49%, transparent 87%);
			opacity: .57;
			transform: translateX(-104%);
			animation: letter-tide 2550ms cubic-bezier(.36, .03, .18, .98) infinite;
		}
		[data-mark='first'] i::after { animation-delay: 65ms; }
		[data-mark='second'] i::after { animation-delay: 105ms; }
		[data-mark='third'] i::after { animation-delay: 135ms; }
		[data-mark='closing'] i::after { animation-delay: 175ms; }
		[data-mark='name'] i::after { animation-delay: 210ms; }
	}
	@keyframes letter-wait-in { from { opacity: 0; } }
	@keyframes letter-tide {
		0% { transform: translateX(-104%); }
		68%, 100% { transform: translateX(105%); }
	}
</style>
