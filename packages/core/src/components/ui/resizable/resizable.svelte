<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import type { Snippet } from 'svelte';

	let {
		first,
		second,
		label,
		value = $bindable(40),
		min = 15,
		max = 85,
		disabled = false,
		ondragchange,
		class: className,
		...rest
	}: PassThrough<{
		first: Snippet;
		second: Snippet;
		label: string;
		value?: number;
		min?: number;
		max?: number;
		disabled?: boolean;
		ondragchange?: (dragging: boolean) => void;
	}> = $props();
	let pane: HTMLDivElement;
	let dragging = $state(false);
	const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));
	const percent = $derived(clamp(value));
	function resize(e: PointerEvent) {
		if (!dragging || disabled) return;
		const box = pane.getBoundingClientRect();
		const offset = pane.matches(':dir(rtl)') ? box.right - e.clientX : e.clientX - box.left;
		value = clamp((100 * offset) / box.width);
	}
</script>

<div class={cn("ui-resizable", className)} bind:this={pane} style:--pane-width={percent + '%'} {...rest}>
	<div>{@render first()}</div>
	<input
		type="range"
		class="ui-handle"
		aria-label={label}
		{min}
		{max}
		{disabled}
		value={percent}
		oninput={(e) => (value = e.currentTarget.valueAsNumber)}
		onpointerdown={(e) => {
			if (disabled || e.button !== 0) return;
			e.preventDefault();
			e.currentTarget.focus();
			e.currentTarget.setPointerCapture(e.pointerId);
			dragging = true;
			ondragchange?.(true);
		}}
		onpointermove={resize}
		onlostpointercapture={() => {
			dragging = false;
			ondragchange?.(false);
		}}
	/>
	<div>{@render second()}</div>
</div>
