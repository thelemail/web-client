<script lang="ts">
	import type { Snippet } from 'svelte';
	import './phrase.css';

	interface Props {
		words: string[];
		revealed: boolean;
		label: string;
		cover: Snippet;
	}

	let { words, revealed, label, cover }: Props = $props();
</script>

<div class="phrase">
	<ol class="phrase-words" class:masked={!revealed} aria-label={label}>
		{#each words as word, i (i)}
			<li class="phrase-word"><span class="n">{i + 1}</span><b>{revealed && word ? word : '••••••'}</b></li>
		{/each}
	</ol>
	{#if !revealed}
		<div class="phrase-cover">{@render cover()}</div>
	{/if}
</div>
