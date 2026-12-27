<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Content } from '../sheet';

	let { ...rest }: ComponentProps<typeof Content> = $props();
</script>

<Content side="bottom" {...rest} />
