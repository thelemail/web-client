<script lang="ts" generics="Props extends Record<string, unknown>">
	import type { Component } from 'svelte';
	import { TooltipProvider } from '$core/components/ui/tooltip';

	let { subject: Subject, inputs }: { subject: Component<Props>; inputs: Props } = $props();
</script>

<TooltipProvider delayDuration={350} disableHoverableContent>
	<div class="mail-app">
		<Subject {...inputs} />
	</div>
</TooltipProvider>
