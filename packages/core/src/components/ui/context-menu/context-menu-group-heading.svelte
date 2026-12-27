<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof ContextMenu.GroupHeading> = $props();
</script>

<ContextMenu.GroupHeading bind:ref class={cn('menu-label', className)} data-slot="context-menu-group-heading" {...rest} />
