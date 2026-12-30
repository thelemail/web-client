export class PhraseQuiz {
	readonly questions: { index: number; word: string }[];
	answers = $state<string[]>([]);
	readonly correct = $derived.by(() => this.questions.every((_, i) => this.matches(i)));

	constructor(words: string[], count = 3) {
		const pool = words.map((word, index) => ({ index, word }));
		const random = crypto.getRandomValues(new Uint32Array(count));
		this.questions = Array.from(random, (r) => pool.splice(r % pool.length, 1)[0]).sort((a, b) => a.index - b.index);
		this.answers = this.questions.map(() => '');
	}

	matches(i: number): boolean {
		return this.answers[i].trim().toLowerCase() === this.questions[i].word;
	}
}
