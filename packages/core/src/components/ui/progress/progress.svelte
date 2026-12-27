<script lang="ts">
	import { Progress as Primitive } from 'bits-ui';
	import { cn, type WithoutChildrenOrChild } from '$core/utils.js';

	let {
		ref = $bindable(null),
		value = null,
		max = 100,
		tone = 'primary',
		class: className,
		...rest
	}: WithoutChildrenOrChild<Primitive.RootProps> & {
		tone?: 'primary' | 'muted' | 'warning' | 'danger';
	} = $props();

	const limit = $derived(Number.isFinite(max) && max > 0 ? max : 100);
	const current = $derived(value == null || !Number.isFinite(value) ? null : Math.max(0, Math.min(value, limit)));
</script>

<Primitive.Root
	bind:ref
	data-slot="progress"
	data-tone={tone}
	value={current}
	max={limit}
	class={cn('ui-progress', className)}
	{...rest}
>
	<span data-slot="progress-indicator" style:--progress={current === null ? undefined : current / limit}></span>
</Primitive.Root>
