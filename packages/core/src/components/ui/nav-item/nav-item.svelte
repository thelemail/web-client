<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import { Badge } from '$core/components/ui/badge';
	import { MotionIcon } from '$core/components/ui/motion-icon';
	import Icon from '$core/components/Icon.svelte';
	import type { IconName } from '$core/icons/liaison';
	import { hasMotion, type Gesture, type MotionIconName } from '$core/icons/motion';

	let {
		icon,
		gesture,
		label,
		size = 'md',
		active = false,
		expanded,
		count,
		href,
		onclick,
		class: className,
		...rest
	}: PassThrough<{
		icon: MotionIconName | IconName;
		gesture?: Gesture;
		label: string;
		size?: 'md' | 'lg';
		active?: boolean;
		expanded?: boolean;
		count?: number;
		href?: string;
		onclick?: () => void;
	}> = $props();
</script>

{#snippet content()}
	{#if gesture}<MotionIcon name={gesture} active={active || expanded} />{:else if hasMotion(icon)}<MotionIcon name={icon} active={active || expanded} />{:else}<Icon {icon} size={16} />{/if}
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
		data-size={size}
		{...rest}
	>
		{@render content()}
	</a>
{:else}
	<button
		data-slot="nav-item"
		class={cn('fld ui-nav-item', active && 'active', className)}
		type="button"
		aria-current={active ? 'page' : undefined}
		aria-expanded={expanded}
		{onclick}
		data-size={size}
		{...rest}
	>
		{@render content()}
	</button>
{/if}
