<script lang="ts">
	import { Field } from '$core/components/ui/field';
	import { Input } from '$core/components/ui/input';
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	let {
		value = $bindable(''),
		id,
		label,
		type = 'text',
		placeholder = '',
		mono = false,
		invalid = false,
		describedby,
		autocomplete = 'off',
		inputmode,
		maxlength,
		disabled = false,
		readonly = false,
		focus = false,
		normalize,
		suffix,
		aux
	}: {
		value?: string;
		id: string;
		label: string;
		type?: 'text' | 'email';
		placeholder?: string;
		mono?: boolean;
		invalid?: boolean;
		describedby?: string;
		autocomplete?: HTMLInputAttributes['autocomplete'];
		inputmode?: HTMLInputAttributes['inputmode'];
		maxlength?: number;
		disabled?: boolean;
		readonly?: boolean;
		focus?: boolean;
		normalize?: (raw: string) => string;
		suffix?: Snippet;
		aux?: Snippet;
	} = $props();

	let input: HTMLInputElement | null = $state(null);

	$effect(() => {
		if (focus && input && !disabled && !readonly) input.focus();
	});

	function onInput(e: Event & { currentTarget: HTMLInputElement }) {
		const raw = e.currentTarget.value;
		value = normalize ? normalize(raw) : raw;
		if (value !== raw) e.currentTarget.value = value;
	}
</script>

<Field {id} {label} {aux} {invalid} {describedby}>
	{#snippet children(control)}
		<div class:af-suffixed={!!suffix} class:bad={invalid} class:contents={!suffix}>
			<Input
				{...control}
				bind:ref={input}
				class={mono ? 'mono' : undefined}
				{type}
				{value}
				{placeholder}
				{autocomplete}
				{inputmode}
				{maxlength}
				{disabled}
				{readonly}
				spellcheck="false"
				autocapitalize="none"
				oninput={onInput}
			/>
			{#if suffix}<span class="af-suffix">{@render suffix()}</span>{/if}
		</div>
	{/snippet}
</Field>
