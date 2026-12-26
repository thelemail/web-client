<script lang="ts">
	import '$core/styles/primitives.css';
	import { Toaster, type ToasterProps } from 'svelte-sonner';
	import { m } from '$paraglide/messages.js';
	import Icon from '$core/components/Icon.svelte';
	import { Spinner } from '../spinner';

	let { toastOptions, ...rest }: ToasterProps = $props();
</script>

<Toaster
	position="bottom-center"
	duration={5000}
	toastOptions={{
		unstyled: true,
		closeButtonAriaLabel: m.common_close(),
		...toastOptions,
		classes: {
			toast: 'toast-bar ui-sonner',
			content: 'toast-text',
			actionButton: 'toast-action',
			cancelButton: 'toast-action',
			closeButton: 'toast-dismiss',
			...toastOptions?.classes
		}
	}}
	{...rest}
>
	{#snippet successIcon()}<Icon icon="check" size={18} />{/snippet}
	{#snippet infoIcon()}<Icon icon="info" size={18} />{/snippet}
	{#snippet errorIcon()}<Icon icon="spam" size={18} />{/snippet}
	{#snippet warningIcon()}<Icon icon="warning" size={18} />{/snippet}
	{#snippet loadingIcon()}<Spinner size={18} />{/snippet}
</Toaster>
