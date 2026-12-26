<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: AlertDialog.DescriptionProps = $props();
</script>

<AlertDialog.Description bind:ref class={cn('dialog-description', className)} data-slot="alert-dialog-description" {...rest} />
