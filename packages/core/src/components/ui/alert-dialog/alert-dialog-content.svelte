<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let {
		ref = $bindable(null),
		class: className,
		onOpenAutoFocus,
		...rest
	}: AlertDialog.ContentProps = $props();
</script>

<AlertDialog.Portal>
	<AlertDialog.Overlay class="dialog-overlay" />
	<AlertDialog.Content
		bind:ref
		onOpenAutoFocus={(event) => {
			onOpenAutoFocus?.(event);
			if (event.defaultPrevented) return;
			const cancel = ref?.querySelector<HTMLElement>('[data-alert-dialog-cancel]:not(:disabled)');
			if (!cancel) return;
			event.preventDefault();
			cancel.focus({ preventScroll: true });
		}}
		class={cn('dialog', className)}
		{...rest}
	/>
</AlertDialog.Portal>
