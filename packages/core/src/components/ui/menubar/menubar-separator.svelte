<script lang="ts">
	import { Menubar } from 'bits-ui';
	import type { ComponentProps } from 'svelte';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: ComponentProps<typeof Menubar.Separator> = $props();
</script>

<Menubar.Separator bind:ref class={cn('menu-sep', className)} data-slot="menubar-separator" {...rest} />
