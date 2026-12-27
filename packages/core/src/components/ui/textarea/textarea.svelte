<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$core/utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		density = 'md',
		...rest
	}: WithElementRef<HTMLTextareaAttributes, HTMLTextAreaElement> & {
		density?: 'sm' | 'md' | 'lg';
	} = $props();
</script>

<textarea
	bind:this={ref}
	bind:value
	data-slot="textarea"
	class={cn('field-input', density === 'sm' && 'field-sm', density === 'lg' && 'field-lg', className)}
	{...rest}
></textarea>
