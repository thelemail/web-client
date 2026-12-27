<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { cn } from '$core/utils.js';

	let { ref = $bindable(null), class: className, ...rest }: AlertDialog.TitleProps = $props();
</script>

<AlertDialog.Title bind:ref class={cn('dialog-title', className)} data-slot="alert-dialog-title" {...rest} />
