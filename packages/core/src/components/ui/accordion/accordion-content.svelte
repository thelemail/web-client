<script lang="ts">
	import '$core/styles/primitives.css';
	import { Accordion } from 'bits-ui';
	import { cn, type WithoutChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: WithoutChild<Accordion.ContentProps> = $props();
</script>

<Accordion.Content
	bind:ref
	data-slot="accordion-content"
	class={cn('ui-disclosure-panel', className)}
	{...rest}
>
	<div>{@render children?.()}</div>
</Accordion.Content>
