<script lang="ts">
	import type { Snippet } from "svelte";
	import type { HTMLAttributes } from "svelte/elements";
	import Icon from "$core/components/Icon.svelte";
	import { cn } from "$core/utils.js";

	let {
		pressed = $bindable(),
		onPressedChange,
		onremove,
		removeLabel,
		href,
		size = "md",
		disabled = false,
		leading,
		children,
		onclick,
		class: className,
		...restProps
	}: Omit<HTMLAttributes<HTMLElement>, "children"> & {
		pressed?: boolean;
		onPressedChange?: (pressed: boolean) => void;
		onremove?: () => void;
		removeLabel?: string;
		href?: string;
		size?: "sm" | "md";
		disabled?: boolean;
		leading?: Snippet;
		children: Snippet;
	} = $props();

	const toggle = $derived(pressed !== undefined);
	const interactive = $derived(toggle || !!href || !!onclick);
	const classes = $derived(cn("chip", size === "sm" && "chip-sm", onremove && "chip-removable", className));

	function flip(e: MouseEvent & { currentTarget: EventTarget & HTMLElement }) {
		if (disabled) return;
		pressed = !pressed;
		onPressedChange?.(pressed);
		onclick?.(e);
	}
</script>

{#snippet body()}
	{#if toggle}<Icon icon="check" size={13} class="chip-check" />{/if}
	{#if leading}<span class="chip-lead">{@render leading()}</span>{/if}
	<span class="chip-label">{@render children()}</span>
{/snippet}

{#snippet primary(face: string, slot?: string)}
	{#if href && !toggle}
		<a data-slot={slot} class={face} href={disabled ? undefined : href} aria-disabled={disabled || undefined} onclick={disabled ? undefined : onclick} {...restProps}>{@render body()}</a>
	{:else}
		<button type="button" data-slot={slot} class={face} aria-pressed={pressed} {disabled} onclick={toggle ? flip : onclick} {...restProps}>
			{@render body()}
		</button>
	{/if}
{/snippet}

{#if interactive && !onremove}
	{@render primary(classes, "chip")}
{:else}
	<span data-slot="chip" class={classes} data-pressed={pressed} data-disabled={disabled || undefined} {...interactive ? {} : restProps}>
		{#if interactive}{@render primary("chip-action")}{:else}{@render body()}{/if}
		{#if onremove}
			<button type="button" class="chip-remove" {disabled} aria-label={removeLabel} title={removeLabel} onclick={onremove}>
				<Icon icon="close" size={12} />
			</button>
		{/if}
	</span>
{/if}
