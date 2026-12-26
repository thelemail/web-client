<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import { Badge } from '$core/components/ui/badge';
	import { MotionIcon } from '$core/components/ui/motion-icon';
	import type { MotionIconName } from '$core/icons/motion';

	let {
		icon,
		label,
		active = false,
		count,
		href,
		onclick,
		class: className,
		...rest
	}: PassThrough<{
		icon: MotionIconName;
		label: string;
		active?: boolean;
		count?: number;
		href?: string;
		onclick?: () => void;
	}> = $props();
</script>

{#snippet content()}
	<MotionIcon name={icon} {active} />
	<span class="lbl">{label}</span>
	{#if count}<Badge count tone={icon === 'inbox' ? 'brand' : 'neutral'} class="ct">{count}</Badge>{/if}
{/snippet}

{#if href}
	<a
		data-slot="nav-item"
		class={cn('fld ui-nav-item', active && 'active', className)}
		{href}
		aria-current={active ? 'page' : undefined}
		{onclick}
		{...rest}
	>
		{@render content()}
	</a>
{:else}
	<button
		data-slot="nav-item"
		class={cn('fld ui-nav-item', active && 'active', className)}
		type="button"
		aria-pressed={active}
		{onclick}
		{...rest}
	>
		{@render content()}
	</button>
{/if}
