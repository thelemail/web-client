<script lang="ts">
	import { Accordion as AccordionPrimitive } from 'bits-ui';
	import type { WithoutChildrenOrChild } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import * as Accordion from '../accordion';
	import { Spinner } from '../spinner';
	import Icon from '$core/components/Icon.svelte';

	let {
		label,
		steps,
		open = $bindable(false),
		class: className,
		...rest
	}: WithoutChildrenOrChild<Omit<AccordionPrimitive.RootProps, 'type' | 'value' | 'onValueChange'>> & {
		label: string;
		steps: { label: string; state: 'pending' | 'running' | 'done' | 'failed'; detail?: string }[];
		open?: boolean;
	} = $props();
</script>

<Accordion.Root {...rest} class={className} type="single" bind:value={() => (open ? 'steps' : ''), (v) => (open = !!v)}>
	<Accordion.Item value="steps">
		<Accordion.Trigger>{label}</Accordion.Trigger>
		<Accordion.Content>
			<ol class="ui-trace" aria-live="polite">
				{#each steps as step, index (index)}
					<li data-state={step.state}>
						{#if step.state === 'running'}<Spinner />
						{:else}<Icon
								icon={step.state === 'done' ? 'check' : step.state === 'failed' ? 'warning' : 'minus'}
							/>{/if}
						<div>
							{step.label}{#if step.detail}<small>{step.detail}</small>{/if}
						</div>
					</li>
				{/each}
			</ol>
		</Accordion.Content>
	</Accordion.Item>
</Accordion.Root>
