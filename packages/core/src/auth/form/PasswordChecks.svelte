<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { passwordReqs } from '../password-policy';

	let { pw }: { pw: string } = $props();

	const reqs = $derived(passwordReqs(pw));
</script>

<ul class="af-checks">
	{#each reqs as r (r.k)}
		<li class:met={r.met}>
			<span class="ic">{#if r.met}<Icon icon="check" size={13} />{:else}<i></i>{/if}</span>{r.label}
		</li>
	{/each}
</ul>
