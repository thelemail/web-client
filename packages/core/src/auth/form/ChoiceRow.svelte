<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon from '$core/components/Icon.svelte';
	import type { IconSource } from '$core/components/Icon.svelte';

	let {
		title,
		detail,
		icon,
		leading,
		...rest
	}: Omit<HTMLButtonAttributes, 'title' | 'children'> & {
		title: string;
		detail?: string;
		icon?: IconSource;
		leading?: Snippet;
	} = $props();
</script>

<button type="button" class="af-choice" {...rest}>
	{#if leading}{@render leading()}{:else if icon}<Icon {icon} size={18} class="af-choice-icon" />{/if}
	<span class="af-choice-text">
		<b title={title}>{title}</b>
		{#if detail}<small>{detail}</small>{/if}
	</span>
	<Icon icon="chevron-right" size={15} class="af-choice-go" />
</button>
