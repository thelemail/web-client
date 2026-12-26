<script lang="ts" module>
	export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info" | "caution";
</script>

<script lang="ts">
	import type { HTMLAnchorAttributes } from "svelte/elements";
	import type { IconName } from "$core/icons/liaison";
	import { Spinner } from "$core/components/ui/spinner";
	import Icon, { type IconSource } from "$core/components/Icon.svelte";
	import { cn, type WithElementRef } from "$core/utils.js";

	let {
		ref = $bindable(null),
		href,
		tone = "neutral",
		icon,
		status = false,
		pending = false,
		count = false,
		size = "md",
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLAnchorAttributes> & {
		tone?: BadgeTone;
		icon?: IconSource | false;
		status?: boolean;
		pending?: boolean;
		count?: boolean;
		size?: "sm" | "md";
	} = $props();

	const STATUS_ICON: Partial<Record<BadgeTone, IconName>> = {
		success: "check",
		warning: "warning",
		danger: "spam",
		info: "info",
		neutral: "minus"
	};

	const shown = $derived(icon ?? (status ? STATUS_ICON[tone] : undefined));
</script>

<svelte:element
	this={href ? "a" : "span"}
	bind:this={ref}
	data-slot="badge"
	data-tone={tone}
	data-status={status || pending || undefined}
	{href}
	class={cn("badge", count && "badge-count", size === "sm" && "badge-sm", className)}
	{...restProps}
>
	{#if pending}<Spinner size={15} />{:else if shown}<Icon icon={shown} size={12} />{/if}{@render children?.()}
</svelte:element>
