<script lang="ts">
	import { Select } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: Select.ContentProps = $props();
</script>

<Select.Portal>
	<Select.Content
		bind:ref
		sideOffset={5}
		class={cn('menu', className)}
		data-slot="select-content"
		{...rest}
	/>
</Select.Portal>
