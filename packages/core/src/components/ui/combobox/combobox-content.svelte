<script lang="ts">
	import { Combobox } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: Combobox.ContentProps = $props();
</script>

<Combobox.Portal>
	<Combobox.Content
		bind:ref
		sideOffset={5}
		class={cn('menu', className)}
		data-slot="combobox-content"
		{...rest}
	/>
</Combobox.Portal>
