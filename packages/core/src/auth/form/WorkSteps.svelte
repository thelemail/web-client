<script lang="ts">
	import { Spinner } from '$core/components/ui/spinner';
	import Icon from '$core/components/Icon.svelte';

	let { lines, at, failed = false }: { lines: string[]; at: number; failed?: boolean } = $props();
</script>

<ol class="af-work" aria-live="polite">
	{#each lines as line, i (i)}
		<li class:done={i < at} class:on={i === at && !failed} class:failed={i === at && failed}>
			<span class="ic">
				{#if i < at}<Icon icon="check" size={19} />
				{:else if i === at && failed}<Icon icon="warning" size={19} />
				{:else if i === at}<Spinner size={19} />{/if}
			</span>
			{line}
		</li>
	{/each}
</ol>
