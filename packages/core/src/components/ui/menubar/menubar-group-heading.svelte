<script lang="ts">
	import { Menubar } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof Menubar.GroupHeading> = $props();
</script>

<Menubar.GroupHeading bind:ref class={cn('menu-label', className)} data-slot="menubar-group-heading" {...rest} />
