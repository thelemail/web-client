<script lang="ts">
	import type { HTMLAttributes } from 'svelte/elements';
	import type { Snippet } from 'svelte';
	import { cn } from '$core/utils.js';

	let {
		tone = 'info',
		icon,
		action,
		class: className,
		children,
		...rest
	}: HTMLAttributes<HTMLDivElement> & {
		tone?: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
		icon?: Snippet;
		action?: Snippet;
	} = $props();
</script>

<div data-slot="alert" data-tone={tone} class={cn('ui-alert', className)} role={tone === 'danger' ? 'alert' : 'status'} {...rest}>
	{#if icon}{@render icon()}{/if}
	<div class="ui-alert-body">{@render children?.()}</div>
	{#if action}{@render action()}{/if}
</div>
