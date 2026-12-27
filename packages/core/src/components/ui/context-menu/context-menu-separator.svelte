<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof ContextMenu.Separator> = $props();
</script>

<ContextMenu.Separator bind:ref class={cn('menu-sep', className)} data-slot="context-menu-separator" {...rest} />
