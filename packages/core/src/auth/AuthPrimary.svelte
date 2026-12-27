<script lang="ts">
	import { Button, type ButtonProps } from '$core/components/ui/button';

	let { variant = 'primary', children, ...rest }: ButtonProps = $props();
</script>

<Button {variant} size="lg" block class="auth-primary" {...rest}>
	<span class="auth-primary-label">{@render children?.()}</span>
</Button>
