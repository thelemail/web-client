<script lang="ts">
	import { Spinner } from '$core/components/ui/spinner';
	import { Progress } from '$core/components/ui/progress';
	import Icon from '$core/components/Icon.svelte';
	import { faCheck } from '@fortawesome/pro-regular-svg-icons';

	interface Props {
		label: string;
		lines: string[];
		progress: number;
	}

	let { label, lines, progress }: Props = $props();

	const i = $derived(Math.max(0, Math.min(progress, lines.length)));
	const pct = $derived(lines.length ? Math.min(100, Math.round((i / lines.length) * 100)) : 0);
</script>

<div class="cer-progress">
	<Progress class="cp-bar" value={pct} aria-label={label} />
	<div class="cp-label">{label}</div>
	<ul class="cp-lines">
		{#each lines as line, j (j)}
			<li class:done={j < i} class:active={j === i}>
				<span class="cpl-ic">
					{#if j < i}
						<Icon icon={faCheck} size={13} />
					{:else if j === i}
						<Spinner size={15} />
					{:else}
						<span class="pend"></span>
					{/if}
				</span>
				{line}
			</li>
		{/each}
	</ul>
</div>
