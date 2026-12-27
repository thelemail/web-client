<script lang="ts">
	import { Menubar } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: Menubar.ContentProps = $props();
</script>

<Menubar.Portal>
	<Menubar.Content
		bind:ref
		sideOffset={5}
		class={cn('menu', className)}
		data-slot="menubar-content"
		{...rest}
	/>
</Menubar.Portal>
