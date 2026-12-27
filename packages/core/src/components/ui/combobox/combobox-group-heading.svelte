<script lang="ts">
	import { Combobox } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof Combobox.GroupHeading> = $props();
</script>

<Combobox.GroupHeading bind:ref class={cn('menu-label', className)} data-slot="combobox-group-heading" {...rest} />
