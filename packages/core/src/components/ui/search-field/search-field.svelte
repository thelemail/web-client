<script lang="ts">
	import type { HTMLInputAttributes } from "svelte/elements";
	import Icon from "$core/components/Icon.svelte";
	import { Button } from "$core/components/ui/button";
	import { Input } from "$core/components/ui/input";
	import { cn, type WithElementRef } from "$core/utils.js";

	let {
		ref = $bindable(null),
		value = $bindable(""),
		size = "md",
		shortcut,
		clearLabel,
		class: className,
		...restProps
	}: WithElementRef<Omit<HTMLInputAttributes, "type" | "size" | "files">, HTMLInputElement> & {
		size?: "sm" | "md" | "lg";
		shortcut?: string;
		clearLabel?: string;
	} = $props();
</script>

<label class={cn("search-field", className)} data-slot="search-field" data-size={size}>
	<Icon icon="search" />
	<Input
		bind:ref
		bind:value
		type="search"
		density={size}
		{...restProps}
	/>
	{#if clearLabel && value}
		<Button
			variant="ghost"
			size="icon-sm"
			class="search-clear"
			aria-label={clearLabel}
			onclick={() => {
				value = "";
				ref?.focus();
			}}
		>
			<Icon icon="close" size={15} />
		</Button>
	{:else if shortcut}<kbd aria-hidden="true">{shortcut}</kbd>{/if}
</label>
