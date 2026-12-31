<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { wordlist } from '@scure/bip39/wordlists/english.js';
	import { m } from '$paraglide/messages.js';
	import './phrase.css';

	interface Props {
		words: string[];
		lengths?: number[];
		bad?: boolean;
		disabled?: boolean;
		focus?: boolean;
		labelledby: string;
		describedby: string;
		oninput?: () => void;
		onsubmit?: () => void;
	}

	let { words = $bindable(), lengths = [], bad = false, disabled = false, focus = false, labelledby, describedby, oninput, onsubmit }: Props = $props();

	let inputs: HTMLInputElement[] = $state([]);
	const last = $derived(words.length - 1);

	$effect(() => {
		if (focus) untrack(() => inputs[0]?.focus());
	});

	function edit(next: string[]) {
		words = next;
		oninput?.();
	}

	function type(i: number, v: string) {
		const clean = v.toLowerCase().replace(/[^a-z]/g, '');
		edit(words.map((w, k) => (k === i ? clean : w)));
	}

	function paste(i: number, e: ClipboardEvent) {
		const tokens = (e.clipboardData?.getData('text') ?? '').toLowerCase().match(/[a-z]+/g) ?? [];
		if (tokens.length < 2) return;
		e.preventDefault();
		if (tokens.length !== words.length && lengths.includes(tokens.length)) {
			edit(tokens);
			void tick().then(() => inputs[tokens.length - 1]?.focus());
			return;
		}
		const start = tokens.length === words.length ? 0 : i;
		edit(words.map((w, k) => (k >= start && k - start < tokens.length ? tokens[k - start] : w)));
		inputs[Math.min(last, start + tokens.length - 1)]?.focus();
	}

	function key(i: number, e: KeyboardEvent) {
		if (e.key === ' ' || (e.key === 'Enter' && i < last)) {
			e.preventDefault();
			inputs[i + 1]?.focus();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (words.every((w) => w.length > 0)) onsubmit?.();
		} else if (e.key === 'Backspace' && words[i] === '' && i > 0) {
			e.preventDefault();
			inputs[i - 1]?.focus();
		}
	}
</script>

<div class="phrase-words" role="group" aria-labelledby={labelledby}>
	{#each words as w, i (i)}
		{@const wrong = bad && w.length > 0 && !wordlist.includes(w)}
		<label class="phrase-word" class:bad={wrong}>
			<span class="n">{i + 1}</span>
			<input
				value={w}
				bind:this={inputs[i]}
				spellcheck="false"
				autocomplete="off"
				autocapitalize="none"
				{disabled}
				aria-label={m.auth_s_word_label({ n: i + 1, total: words.length })}
				oninput={(e) => type(i, e.currentTarget.value)}
				onpaste={(e) => paste(i, e)}
				onkeydown={(e) => key(i, e)}
				aria-invalid={wrong || undefined}
				aria-describedby={describedby}
			/>
		</label>
	{/each}
</div>
