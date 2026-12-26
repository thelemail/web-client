<script lang="ts">
	import '$core/styles/primitives.css';
	import { Accordion } from 'bits-ui';
	import { cn, type WithoutChild } from '$core/utils.js';
	import Icon from '$core/components/Icon.svelte';

	let {
		ref = $bindable(null),
		class: className,
		children,
		...rest
	}: WithoutChild<Accordion.TriggerProps> = $props();
</script>

<Accordion.Header>
	<Accordion.Trigger bind:ref data-slot="accordion-trigger" class={cn('ui-disclosure', className)} {...rest}>
		{@render children?.()}
		<Icon icon="chevron-down" size={16} />
	</Accordion.Trigger>
</Accordion.Header>
