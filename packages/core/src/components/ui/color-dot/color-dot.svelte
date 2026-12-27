<script lang="ts">
	import { type PassThrough } from '$core/utils.js';
	let { color, class: className, ...rest }: PassThrough<{ color?: string; class?: string }> = $props();
</script>

<span data-slot="color-dot" class={className} style:--dot-color={color} aria-hidden="true" {...rest}></span>
