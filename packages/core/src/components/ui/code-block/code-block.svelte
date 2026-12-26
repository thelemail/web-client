<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '../button';
	import { onDestroy } from 'svelte';

	let {
		code,
		label,
		copyLabel,
		copiedLabel,
		errorLabel,
		class: className,
		...rest
	}: PassThrough<{
		code: string;
		label: string;
		copyLabel: string;
		copiedLabel: string;
		errorLabel: string;
	}> = $props();
	let state = $state<'idle' | 'copied' | 'error'>('idle');
	let timer: ReturnType<typeof setTimeout>;
	onDestroy(() => clearTimeout(timer));
	async function copy() {
		clearTimeout(timer);
		try {
			await navigator.clipboard.writeText(code);
			state = 'copied';
		} catch {
			state = 'error';
		}
		timer = setTimeout(() => (state = 'idle'), 2400);
	}
</script>

<div class={cn("ui-code", className)} {...rest}>
	<header>
		<span>{label}</span>
		<Button size="sm" variant="ghost" onclick={copy}>
			<Icon icon={state === 'copied' ? 'check' : 'copy'} />
			<span aria-live="polite">
				{state === 'copied' ? copiedLabel : state === 'error' ? errorLabel : copyLabel}
			</span>
		</Button>
	</header>
	<pre><code>{code}</code></pre>
</div>
