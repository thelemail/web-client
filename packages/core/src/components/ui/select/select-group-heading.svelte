<script lang="ts">
	import { Select } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof Select.GroupHeading> = $props();
</script>

<Select.GroupHeading bind:ref class={cn('menu-label', className)} data-slot="select-group-heading" {...rest} />
