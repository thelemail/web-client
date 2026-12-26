<script lang="ts">
	import type { HTMLInputAttributes } from "svelte/elements";
	import Icon from "$core/components/Icon.svelte";
	import { Input } from "$core/components/ui/input";
	import { cn, type WithElementRef } from "$core/utils.js";

	let {
		ref = $bindable(null),
		value = $bindable(""),
		size = "md",
		shortcut,
		class: className,
		...restProps
	}: WithElementRef<Omit<HTMLInputAttributes, "type" | "size" | "files">, HTMLInputElement> & {
		size?: "sm" | "md" | "lg";
		shortcut?: string;
	} = $props();
</script>

<label class={cn("search-field", className)} data-slot="search-field">
	<Icon icon="search" size={15} />
	<Input
		bind:ref
		bind:value
		type="search"
		density={size}
		{...restProps}
	/>
	{#if shortcut}<kbd aria-hidden="true">{shortcut}</kbd>{/if}
</label>
