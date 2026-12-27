<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import { MediaQuery } from 'svelte/reactivity';
	import { cn } from '$core/utils.js';
	const narrow = new MediaQuery('(max-width: 640px)');
	let { ref = $bindable(null), class: className, ...rest }: ContextMenu.ContentProps = $props();
</script>

<ContextMenu.Portal>
	<ContextMenu.Content
		bind:ref
		side={narrow.current ? 'bottom' : undefined}
		sideOffset={5}
		collisionPadding={8}
		class={cn('menu', className)}
		data-slot="context-menu-content"
		{...rest}
	/>
</ContextMenu.Portal>
