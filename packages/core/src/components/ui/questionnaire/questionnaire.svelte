<script lang="ts">
	import '$core/styles/patterns.css';
	import { Button } from '../button';
	import { Checkbox } from '../checkbox';
	import { RadioGroup, RadioGroupItem } from '../radio-group';
	import { Textarea } from '../textarea';

	type Question = { id: string; title: string; optional?: boolean } & (
		| { type: 'text' }
		| { type: 'single' | 'multiple'; options: string[] }
	);
	let {
		questions,
		answers = $bindable({}),
		index = $bindable(0),
		previous,
		next,
		finish,
		onfinish
	}: {
		questions: Question[];
		answers?: Record<string, string[]>;
		index?: number;
		previous: string;
		next: string;
		finish: string;
		onfinish: (answers: Record<string, string[]>) => void;
	} = $props();
	const question = $derived(questions[index]);
	const value = $derived(answers[question?.id] ?? []);
	function update(items: string[]) {
		answers = { ...answers, [question.id]: items };
	}
</script>

{#if question}
	<fieldset class="ui-question">
		<legend aria-live="polite">{question.title}</legend>
		{#if question.type === 'text'}
			<Textarea
				aria-label={question.title}
				value={value[0] ?? ''}
				oninput={(e) => update([e.currentTarget.value])}
			/>
		{:else if question.type === 'single'}
			<RadioGroup aria-label={question.title} value={value[0] ?? ''} onValueChange={(v) => update([v])}>
				{#each question.options as option (option)}
					<label><RadioGroupItem value={option} />{option}</label>
				{/each}
			</RadioGroup>
		{:else}
			{#each question.options as option (option)}
				<label>
					<Checkbox
						checked={value.includes(option)}
						onCheckedChange={(checked) =>
							update(checked ? [...value, option] : value.filter((v) => v !== option))}
					/>{option}
				</label>
			{/each}
		{/if}
		<footer>
			<Button size="sm" variant="ghost" disabled={!index} onclick={() => index--}>{previous}</Button>
			<span>{index + 1} / {questions.length}</span>
			<Button
				size="sm"
				variant="primary"
				disabled={!question.optional && !value.some((s) => s.trim())}
				onclick={() => (index + 1 < questions.length ? index++ : onfinish(answers))}
			>
				{index + 1 < questions.length ? next : finish}
			</Button>
		</footer>
	</fieldset>
{/if}
