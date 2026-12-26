<script lang="ts">
	import { Field } from '$core/components/ui/field';
	import { Input } from '$core/components/ui/input';
	import { Button } from '$core/components/ui/button';
	import { tick, type Snippet } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { m } from '$paraglide/messages.js';

	let {
		id: givenId,
		label,
		value = $bindable(''),
		placeholder,
		autocomplete,
		aux,
		onEnter,
		show = $bindable(false),
		error,
		invalid = false,
		describedby,
		focusOnMount = false,
		focus = false,
		mono = true,
		disabled = false
	}: {
		id?: string;
		label: string;
		value: string;
		placeholder?: string;
		autocomplete?: 'current-password' | 'new-password' | 'off';
		aux?: Snippet;
		onEnter?: () => void;
		show?: boolean;
		error?: string;
		invalid?: boolean;
		describedby?: string;
		focusOnMount?: boolean;
		focus?: boolean;
		mono?: boolean;
		disabled?: boolean;
	} = $props();

	let input: HTMLInputElement | null = $state(null);
	const fallbackId = $props.id();
	const id = $derived(givenId ?? fallbackId);

	async function toggleVisibility() {
		if (!input || disabled) return;
		const { selectionStart, selectionEnd, selectionDirection } = input;
		show = !show;
		await tick();
		if (input?.getClientRects().length && selectionStart !== null && selectionEnd !== null) {
			input.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
		}
	}

	$effect(() => {
		if (focus && input && !disabled) input.focus();
	});
</script>

<Field {id} {label} {aux} {error} {invalid} {describedby}>
	{#snippet children(control)}
		<div class="ui-password" data-slot="password-field">
			<Input
				{...control}
				bind:ref={input}
				class={mono ? 'mono' : undefined}
				type={show ? 'text' : 'password'}
				bind:value
				{placeholder}
				autocomplete={autocomplete ?? 'off'}
				autofocus={focusOnMount}
				{disabled}
				onkeydown={(e) => {
					if (e.key === 'Enter' && onEnter) {
						e.preventDefault();
						onEnter();
					}
				}}
			/>
			<Button
				variant="ghost"
				size="icon-sm"
				class="ui-password-reveal"
				{disabled}
				aria-controls={id}
				aria-label={show ? m.common_hide_password() : m.common_show_password()}
				onmousedown={(event) => {
					if (input === document.activeElement) event.preventDefault();
				}}
				onclick={toggleVisibility}
			>
				<Icon icon={show ? 'eye-off' : 'eye'} />
			</Button>
		</div>
	{/snippet}
</Field>
