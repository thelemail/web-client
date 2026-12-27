<script lang="ts">
	import { type PassThrough } from '$core/utils.js';
	let { unread, class: className, ...rest }: PassThrough<{ unread: boolean }> = $props();
</script>

<span aria-hidden="true" data-slot="unread-dot" data-unread={unread} class={className} {...rest}></span>
