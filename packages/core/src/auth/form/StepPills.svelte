<script lang="ts">
	import { m } from '$paraglide/messages.js';

	let { total, current }: { total: number; current: number } = $props();
</script>

<ol class="af-steps" aria-label={m.auth_step_of({ step: Math.min(current + 1, total), total })}>
	{#each { length: total }, i (i)}<li class:on={i <= current}></li>{/each}
</ol>
