<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';

	let { class: className, children, ...rest }: HTMLButtonAttributes = $props();
</script>

<button type="button" data-slot="popover-item" class={cn('menu-item', className)} {...rest}>
	{@render children?.()}
</button>
