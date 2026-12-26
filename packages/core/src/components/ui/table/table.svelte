<script lang="ts">
	import type { WithElementRef } from "$core/utils.js";
	import type { HTMLTableAttributes } from "svelte/elements";

	let {
		ref = $bindable(null),
		class: className,
		children,
		...restProps
	}: WithElementRef<HTMLTableAttributes> = $props();
</script>

<div data-slot="table-container" class="table-scroll">
	<table bind:this={ref} data-slot="table" class={className} {...restProps}>
		{@render children?.()}
	</table>
</div>
