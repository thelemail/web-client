<script lang="ts">
	import { Menubar } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: Menubar.SubContentProps = $props();
</script>

<Menubar.Portal>
	<Menubar.SubContent
		bind:ref
		sideOffset={5}
		class={cn('menu', className)}
		data-slot="menubar-sub-content"
		{...rest}
	/>
</Menubar.Portal>
