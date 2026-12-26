<script lang="ts" module>
	import type { HTMLAnchorAttributes, HTMLButtonAttributes } from "svelte/elements";
	import { type VariantProps, tv } from "tailwind-variants";
	import { cn, type WithElementRef } from "$core/utils.js";
	import type { TipTether } from "$core/components/ui/tooltip/shared";

	export const buttonVariants = tv({
		base: "btn",
		variants: {
			variant: {
				primary: "btn-primary",
				secondary: "btn-neutral",
				outline: "btn-outline",
				link: "btn-link",
				linkMuted: "btn-link-muted",
				tonal: "btn-tonal",
				neutral: "btn-neutral",
				ghost: "btn-ghost",
				ghostDanger: "btn-ghost-danger",
				danger: "btn-danger",
				dangerSolid: "btn-danger-solid",
				caution: "btn-caution"
			},
			size: {
				xs: "btn-xs",
				sm: "btn-sm",
				md: "",
				lg: "btn-lg",
				"icon-xs": "btn-xs btn-icon",
				"icon-sm": "btn-sm btn-icon",
				icon: "btn-icon",
				"icon-lg": "btn-lg btn-icon"
			},
			block: {
				true: "btn-block"
			}
		},
		defaultVariants: {
			variant: "neutral",
			size: "md",
			block: false
		}
	});

	export type ButtonVariant = VariantProps<typeof buttonVariants>["variant"];
	export type ButtonSize = VariantProps<typeof buttonVariants>["size"];

	export type ButtonProps = WithElementRef<HTMLButtonAttributes> &
		WithElementRef<HTMLAnchorAttributes> & {
			variant?: ButtonVariant;
			size?: ButtonSize;
			block?: boolean;
			busy?: boolean;
			busyLabel?: string;
			feedback?: { state?: "success" | "error"; success: string; error: string };
			tooltip?: string;
			tooltipSide?: "top" | "bottom" | "left" | "right";
			tooltipTether?: TipTether;
			shortcut?: string;
		};
</script>

<script lang="ts">
	import { delayed } from "$core/async/delayed.svelte";
	import Icon from "$core/components/Icon.svelte";
	import { Spinner } from "$core/components/ui/spinner";
	import * as Tooltip from "$core/components/ui/tooltip/index.js";

	let {
		ref = $bindable(null),
		class: className,
		variant = "neutral",
		size = "md",
		block = false,
		busy = false,
		busyLabel = undefined,
		feedback,
		href = undefined,
		type = "button",
		disabled = false,
		onclick,
		tooltip,
		tooltipSide = "top",
		tooltipTether,
		shortcut,
		children,
		...restProps
	}: ButtonProps = $props();

	const waiting = delayed(() => busy, { minVisible: 0 });
	const visible = $derived(busy && waiting.visible);
	const result = $derived(busy ? undefined : feedback?.state);
	const stacked = $derived(busyLabel !== undefined || busy || !!feedback);
	const passthrough = $derived(restProps as Record<string, unknown>);
	const expanded = $derived(passthrough["aria-expanded"] === true || passthrough["aria-expanded"] === "true");
	let tipOpen = $state(false);

	$effect(() => {
		if (expanded) tipOpen = false;
	});

	function guard(e: MouseEvent & { currentTarget: EventTarget & (HTMLButtonElement | HTMLAnchorElement) }) {
		if (busy || disabled) {
			e.preventDefault();
			return;
		}
		(onclick as ((e: MouseEvent) => void) | null | undefined)?.(e);
	}
</script>

{#snippet content()}
	{#if stacked}
		<span class="btn-stack">
			<span class:conceal={visible || !!result} aria-hidden={!!result || (visible && !!busyLabel) || undefined}>{@render children?.()}</span>
			<span class="btn-busy" aria-hidden={!visible || undefined}>
				<span class="btn-indicator">{#if visible}<Spinner />{/if}</span>
				{busyLabel ?? ""}
			</span>
			{#if feedback}
				<span aria-hidden={result !== "success" || undefined}><Icon icon="check" />{feedback.success}</span>
				<span aria-hidden={result !== "error" || undefined}><Icon icon="retry" />{feedback.error}</span>
			{/if}
		</span>
	{:else}
		{@render children?.()}
	{/if}
{/snippet}

{#snippet element(attrs: Record<string, unknown>)}
	{#if href}
		<a
			bind:this={ref}
			data-slot="button"
			data-result={result}
			class={cn(buttonVariants({ variant, size, block }), className)}
			href={disabled || busy ? undefined : href}
			aria-disabled={disabled || busy || undefined}
			aria-busy={busy || undefined}
			role={disabled || busy ? "link" : undefined}
			tabindex={disabled ? -1 : busy ? 0 : undefined}
			{...attrs}
		>
			{@render content()}
		</a>
	{:else}
		<button
			bind:this={ref}
			data-slot="button"
			data-result={result}
			class={cn(buttonVariants({ variant, size, block }), className)}
			{type}
			{disabled}
			aria-disabled={busy || disabled || undefined}
			aria-busy={busy || undefined}
			{...attrs}
		>
			{@render content()}
		</button>
	{/if}
{/snippet}

{#if tooltip && tooltipTether}
	<Tooltip.Trigger
		{...passthrough}
		tether={tooltipTether}
		payload={{ label: tooltip, shortcut }}
		aria-label={(passthrough["aria-label"] as string | undefined) ?? tooltip}
		onclick={guard}
	>
		{#snippet child({ props })}
			{@render element(props)}
		{/snippet}
	</Tooltip.Trigger>
{:else if tooltip}
	<Tooltip.Root
		ignoreNonKeyboardFocus
		disabled={expanded}
		bind:open={
			() => tipOpen && !expanded,
			(next) => {
				tipOpen = next && !expanded;
			}
		}
	>
		<Tooltip.Trigger {...passthrough} aria-label={(passthrough["aria-label"] as string | undefined) ?? tooltip} onclick={guard}>
			{#snippet child({ props })}
				{@render element(props)}
			{/snippet}
		</Tooltip.Trigger>
		<Tooltip.Content side={tooltipSide}>{tooltip}{#if shortcut}<kbd>{shortcut}</kbd>{/if}</Tooltip.Content>
	</Tooltip.Root>
{:else}
	{@render element({ ...restProps, onclick: guard })}
{/if}{#if busyLabel || feedback}
	<span class="sr-only" role="status">{visible ? busyLabel : result ? feedback?.[result] : ""}</span>
{/if}
