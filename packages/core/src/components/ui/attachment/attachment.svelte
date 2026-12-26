<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '../button';
	import { Progress } from '../progress';
	import type { Snippet } from 'svelte';

	let {
		name,
		detail,
		progress,
		error,
		onopen,
		remove,
		retry,
		actions,
		class: className,
		...rest
	}: PassThrough<{
		name: string;
		detail?: string;
		progress?: number | null;
		error?: string;
		onopen?: () => void;
		remove?: { label: string; onclick: () => void };
		retry?: { label: string; onclick: () => void };
		actions?: Snippet;
	}> = $props();
</script>

<div class={cn("ui-attachment", className)} data-error={!!error} {...rest}>
	<Icon icon={error ? 'warning' : 'file'} size={20} />
	<div>
		{#if onopen}<button type="button" class="ui-filename" title={name} onclick={onopen}>{name}</button>
		{:else}<span class="ui-filename" title={name}>{name}</span>{/if}
		{#if error}<span role="alert">{error}</span>{:else if detail}<small>{detail}</small>{/if}
		{#if progress !== undefined && !error}<Progress aria-label={name} value={progress} />{/if}
	</div>
	{#if error && retry}<Button size="sm" variant="ghost" onclick={retry.onclick}>{retry.label}</Button>{/if}
	{@render actions?.()}
	{#if remove}<Button size="icon-sm" variant="ghost" aria-label={remove.label} onclick={remove.onclick}>
			<Icon icon="close" />
		</Button>{/if}
</div>
