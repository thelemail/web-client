<script lang="ts">
	import { LinkPreview } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: LinkPreview.ContentProps = $props();
</script>

<LinkPreview.Portal>
	<LinkPreview.Content
		bind:ref
		sideOffset={5}
		class={cn('popover', className)}
		data-slot="hover-card-content"
		{...rest}
	/>
</LinkPreview.Portal>
