<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: ContextMenu.ItemProps = $props();
</script>

<ContextMenu.Item bind:ref class={cn('menu-item', className)} data-slot="context-menu-item" {...rest} />
