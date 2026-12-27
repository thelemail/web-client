<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Label } from '$core/components/ui/label';
	import { cn, type PassThrough } from '$core/utils.js';

	type Control = { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true };

	const uid = $props.id();
	let {
		id = uid,
		label,
		hint,
		error,
		invalid = false,
		describedby,
		reserve = false,
		aux,
		class: className,
		children,
		...rest
	}: PassThrough<{
		id?: string;
		label: string;
		hint?: string;
		error?: string;
		invalid?: boolean;
		describedby?: string;
		reserve?: boolean;
		aux?: Snippet;
		class?: string;
		children: Snippet<[Control]>;
	}> = $props();

	const description = $derived([describedby, error ? id + '-error' : hint && id + '-hint'].filter(Boolean).join(' ') || undefined);
</script>

<div class={cn('field ui-field', className)} data-slot="field" data-invalid={invalid || !!error || undefined} {...rest}>
	<div class="lab">
		<Label id={id === uid ? id + '-label' : uid} for={id}>{label}</Label>
		{#if aux}{@render aux()}{/if}
	</div>
	{@render children({ id, 'aria-invalid': invalid || !!error || undefined, 'aria-describedby': description })}
	{#if reserve || hint || error}
		<div class="ui-field-note">
			{#if error}<p id="{id}-error" class="errtext" role="alert">{error}</p>
			{:else if hint}<p id="{id}-hint" class="ui-hint">{hint}</p>{/if}
		</div>
	{/if}
</div>
