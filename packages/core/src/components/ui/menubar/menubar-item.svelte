<script lang="ts">
	import { Menubar } from 'bits-ui';
	import { cn } from '$core/utils.js';
	let { ref = $bindable(null), class: className, ...rest }: Menubar.ItemProps = $props();
</script>

<Menubar.Item bind:ref class={cn('menu-item', className)} data-slot="menubar-item" {...rest} />
