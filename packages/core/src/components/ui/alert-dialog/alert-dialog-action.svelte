<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { buttonVariants } from '../button';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, child, ...rest }: AlertDialog.ActionProps = $props();
</script>

<AlertDialog.Action
	bind:ref
	class={child ? className : cn(buttonVariants({ variant: 'dangerSolid' }), className)}
	data-slot="alert-dialog-action"
	{child}
	{...rest}
/>
