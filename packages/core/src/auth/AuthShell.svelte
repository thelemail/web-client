<script lang="ts">
	import '$core/auth/auth.css';
	import '$core/auth/form/form.css';
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import Logo from '$core/components/Logo.svelte';
	import { Button } from '$core/components/ui/button';
	import LanguagePicker from '$core/i18n/LanguagePicker.svelte';
	import { m } from '$paraglide/messages.js';
	import Riverbank from './scene/Riverbank.svelte';
	import SignedInStrip from './SignedInStrip.svelte';
	import StorageNotice from './StorageNotice.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import { authSwitch } from './auth-switch';
	import { provideStage } from './stage.svelte';

	let { children, action, strip = true }: { children: Snippet; action?: Snippet; strip?: boolean } = $props();

	const stage = provideStage();
	const swap = $derived(stage.headerSwitch ? authSwitch(page.url) : null);
</script>

<div class="auth">
	<header class="auth-top">
		<a class="auth-brand" href="/" aria-label="Thelemail"><Logo /></a>
		{#if action}
			{@render action()}
		{:else if swap}
			<div class="auth-top-switch">
				<span>{swap.lead}</span>
				<Button variant="outline" size="sm" href={swap.href}>{swap.label}</Button>
			</div>
		{/if}
	</header>
	<main class="auth-middle">
		<StorageNotice />
		{#if strip}<SignedInStrip />{/if}
		{@render children()}
	</main>
	<Riverbank stage={stage.gate} />
	<footer class="auth-foot">
		<nav>
			<a href="https://thelemail.com/terms" target="_blank" rel="noopener">{m.auth_foot_terms()}</a>
			<a href="https://thelemail.com/privacy" target="_blank" rel="noopener">{m.auth_foot_privacy()}</a>
		</nav>
		<div class="auth-foot-tools">
			<ThemeToggle />
			<LanguagePicker />
		</div>
	</footer>
</div>
