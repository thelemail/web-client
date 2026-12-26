<script lang="ts">
	import type { LifecycleContext } from './types';
	import { m } from '$paraglide/messages.js';
	import Rich from '$core/i18n/Rich.svelte';
	import { Button } from '$core/components/ui/button';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import Note from '$core/auth/form/Note.svelte';

	let { ctx }: { ctx: LifecycleContext } = $props();

	const RELEASES = 'https://thelemail.com/export-tool';
	const DOWNLOADS = [
		{ os: 'macOS', href: `${RELEASES}/macos` },
		{ os: 'Windows', href: `${RELEASES}/windows` },
		{ os: 'Linux', href: `${RELEASES}/linux` }
	];
</script>

{#snippet bold(text: string)}<b>{text}</b>{/snippet}

<AuthStep title={m.lc_export_title()} lede={m.lc_export_intro()} width="plan">
	<h2 class="af-head">{m.lc_export_get_heading()}</h2>
	<Note icon="inbox"><Rich text={m.lc_export_get_mbox()} tags={{ b: bold }} /></Note>
	<Note icon="passkey"><Rich text={m.lc_export_get_keys()} tags={{ b: bold }} /></Note>
	<Note icon="gear"><Rich text={m.lc_export_get_settings({ domain: ctx.domain })} tags={{ b: bold }} /></Note>
	<ol class="af-numbered">
		<li>{m.lc_export_step_download()}</li>
		<li>{m.lc_export_step_sign_in()}</li>
		<li>{m.lc_export_step_folder()}</li>
	</ol>
	<div class="af-ways">
		{#each DOWNLOADS as d (d.os)}
			<Button variant="outline" href={d.href} target="_blank" rel="noreferrer noopener">{d.os}</Button>
		{/each}
	</div>
	<Note icon="shield">{m.lc_export_reassure()}</Note>
	<p class="af-fine">{m.lc_export_note()}</p>
</AuthStep>
