<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Input } from '$core/components/ui/input';
	import { m } from '$paraglide/messages.js';
	import type { PhraseQuiz } from './quiz.svelte';

	interface Props {
		quiz: PhraseQuiz;
		disabled?: boolean;
	}

	let { quiz, disabled = false }: Props = $props();
</script>

<div class="quiz">
	{#each quiz.questions as q, i (q.index)}
		{@const ok = quiz.matches(i)}
		{@const bad = quiz.answers[i].length > 0 && !ok}
		<div class="quiz-row" class:ok class:bad>
			<span class="quiz-n" id="quiz-word-{q.index}">{m.settings_ceremony_recovery_word_n({ n: q.index + 1 })}</span>
			<Input
				class="tin mono"
				aria-labelledby="quiz-word-{q.index}"
				bind:value={quiz.answers[i]}
				placeholder="…"
				autocomplete="off"
				autocapitalize="none"
				spellcheck={false}
				{disabled}
			/>
			{#if ok}<Icon icon="check" size={16} />{:else if bad}<Icon icon="close" size={16} />{/if}
		</div>
	{/each}
</div>
