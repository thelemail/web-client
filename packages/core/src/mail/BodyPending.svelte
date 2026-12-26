<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import { Badge } from '$core/components/ui/badge';
	import { Skeleton } from '$core/components/ui/skeleton';

	let { label = m.mail_skeleton_decrypting() }: { label?: string } = $props();
	const lines = ['96%', '100%', '89%', '71%', null, '93%', '100%', '82%', '58%'];
</script>

<div class="bp" aria-busy="true">
	<Badge tone="info" role="status" pending>{label}</Badge>
	<div class="bp-lines" aria-hidden="true">
		{#each lines as width, i (i)}
			{#if width}
				<Skeleton {width} height={13} />
			{:else}
				<div class="bp-gap"></div>
			{/if}
		{/each}
	</div>
</div>

<style>
	.bp { padding: 4px 0 8px; }
	.bp-lines { display: grid; gap: 13px; margin-block-start: var(--space-5); }
	.bp-gap { height: 1px; }
</style>
