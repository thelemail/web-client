<script lang="ts">
	import type { Snippet } from 'svelte';
	import { setRowNames, type RowNames } from './a11y';

	interface Props {
		id?: string;
		t: string;
		titleSnippet?: Snippet;
		d?: string;
		descSnippet?: Snippet;
		col?: boolean;
		children?: Snippet<[RowNames]>;
	}

	let { id, t, titleSnippet, d, descSnippet, col = false, children }: Props = $props();

	const uid = $props.id();
	const hasDesc = $derived(!!descSnippet || !!d);

	const names: RowNames = {
		labelId: `${uid}-t`,
		get descId() {
			return hasDesc ? `${uid}-d` : undefined;
		}
	};

	setRowNames(names);
</script>

<div class="setrow" class:col {id}>
	<div class="info">
		<div class="t" id="{uid}-t">{#if titleSnippet}{@render titleSnippet()}{:else}{t}{/if}</div>
		{#if descSnippet}
			<div class="d" id="{uid}-d">{@render descSnippet()}</div>
		{:else if d}
			<div class="d" id="{uid}-d">{d}</div>
		{/if}
	</div>
	{#if children}<div class="ctl">{@render children(names)}</div>{/if}
</div>
