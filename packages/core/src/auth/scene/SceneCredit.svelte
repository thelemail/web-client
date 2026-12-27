<script lang="ts">
	import * as Popover from '$core/components/ui/popover';
	import { Button } from '$core/components/ui/button';
	import Rich from '$core/i18n/Rich.svelte';
	import { m } from '$paraglide/messages.js';
</script>

{#snippet work(text: string)}<i>{text}</i>{/snippet}

<Popover.Root>
	<Popover.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="linkMuted" class="scene-credit" title={m.auth_scene_source()}>
				<span><Rich text={m.auth_scene_credit()} tags={{ i: work }} /></span>
			</Button>
		{/snippet}
	</Popover.Trigger>
	<Popover.Content side="top" class="scene-source">
		<Popover.Header>
			<Popover.Title>{m.auth_scene_title()}</Popover.Title>
			<Popover.Description><Rich text={m.auth_scene_story()} tags={{ i: work }} /></Popover.Description>
		</Popover.Header>
		<p class="scene-prints"><Rich text={m.auth_scene_prints()} tags={{ i: work }} /></p>
	</Popover.Content>
</Popover.Root>
