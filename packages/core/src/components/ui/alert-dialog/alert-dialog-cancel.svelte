<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { buttonVariants } from '../button';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, child, ...rest }: AlertDialog.CancelProps = $props();
</script>

<AlertDialog.Cancel
	bind:ref
	class={child ? className : cn(buttonVariants({ variant: 'neutral' }), className)}
	data-slot="alert-dialog-cancel"
	{child}
	{...rest}
/>
