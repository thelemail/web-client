<script lang="ts">
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import { cn, type WithElementRef } from '$core/utils.js';

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		density = 'md',
		children,
		...rest
	}: WithElementRef<HTMLSelectAttributes, HTMLSelectElement> & {
		density?: 'sm' | 'md' | 'lg';
	} = $props();
</script>

<select
	bind:this={ref}
	bind:value
	data-slot="native-select"
	class={cn('field-input', density === 'sm' && 'field-sm', density === 'lg' && 'field-lg', className)}
	{...rest}
>
	{@render children?.()}
</select>
