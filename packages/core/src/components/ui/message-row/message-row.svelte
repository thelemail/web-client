<script lang="ts">
	import { cn, type PassThrough } from '$core/utils.js';
	import '$core/styles/patterns.css';
	import type { Snippet } from 'svelte';
	import { m } from '$paraglide/messages.js';
	import { Avatar } from '../avatar';
	import { Checkbox } from '../checkbox';
	import { UnreadDot } from '../unread-dot';
	import { Toggle } from '../toggle';
	import Icon from '$core/components/Icon.svelte';

	let { sender, subject, timestamp, initials, unread, selected = $bindable(false), starred = $bindable(false),
		selectLabel, starLabel, onclick, avatar, preview, class: className, ...rest }: PassThrough<{
		sender: string; subject: string; timestamp: string; initials: string; unread: boolean;
		selected?: boolean; starred?: boolean; selectLabel?: string; starLabel?: string;
		onclick: () => void; avatar?: Snippet; preview?: Snippet;
	}> = $props();
</script>

<div class={cn("ui-message-row", className)} data-unread={unread} data-selected={selected} {...rest}>
	{#if selectLabel}
		<span class="ui-message-avatar">
			{#if avatar}{@render avatar()}{:else}<Avatar {initials} size={22} />{/if}
			<Checkbox aria-label={selectLabel} bind:checked={selected} />
		</span>
	{/if}
	<button type="button" class="ui-message-link" {onclick}>
		{#if unread}<span class="sr-only">{m.mail_row_unread()}</span>{/if}
		{#if !selectLabel}
			{#if avatar}{@render avatar()}{:else}<Avatar {initials} size={22} />{/if}
		{/if}
		<span class="ui-message-lines">
			<span>{sender}</span>
			<span>{subject}{@render preview?.()}</span>
		</span>
		<span class="ui-message-time"><UnreadDot {unread} />{timestamp}</span>
	</button>
	{#if starLabel}<Toggle variant="star" size="sm" bind:pressed={starred} aria-label={starLabel}><Icon icon={starred ? 'starred-on' : 'starred'} /></Toggle>{/if}
</div>
