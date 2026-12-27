<script lang="ts">
	import { cn, type WithElementRef } from "$core/utils.js";
	import type { HTMLInputAttributes, HTMLInputTypeAttribute } from "svelte/elements";

	type InputType = Exclude<HTMLInputTypeAttribute, "file">;

	type Props = WithElementRef<
		Omit<HTMLInputAttributes, "type"> & { density?: "sm" | "md" | "lg" } &
			({ type: "file"; files?: FileList } | { type?: InputType; files?: undefined }),
		HTMLInputElement
	>;

	let {
		ref = $bindable(null),
		value = $bindable(),
		type,
		files = $bindable(),
		class: className,
		density = "md",
		"data-slot": dataSlot = "input",
		...restProps
	}: Props = $props();

	const classes = $derived(cn("field-input", density === "sm" && "field-sm", density === "lg" && "field-lg", className));
</script>

{#if type === "file"}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={classes}
		type="file"
		bind:files
		bind:value
		{...restProps}
	/>
{:else}
	<input
		bind:this={ref}
		data-slot={dataSlot}
		class={classes}
		{type}
		bind:value
		{...restProps}
	/>
{/if}
