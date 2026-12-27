<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { cn } from '$core/utils.js';
	import Icon from '$core/components/Icon.svelte';

	let { class: className, children, ...rest }: HTMLButtonAttributes = $props();
</script>

<button type="button" data-slot="update-strip" class={cn('update-strip', className)} {...rest}>
	<Icon icon="up" size={14} />
	<span>{@render children?.()}</span>
</button>
