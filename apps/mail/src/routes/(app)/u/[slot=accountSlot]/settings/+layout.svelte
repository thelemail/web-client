<script lang="ts">
	import { Button } from '$core/components/ui/button';
	import { Spinner } from '$core/components/ui/spinner';
	import '$core/settings/settings.css';
	import '$core/lifecycle/lifecycle.css';
	import Icon from '$core/components/Icon.svelte';
	import { page } from '$app/state';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import SettingsNav from '$core/settings/SettingsNav.svelte';
	import SettingsMenu from '$core/settings/SettingsMenu.svelte';
	import SettingsSearch from '$core/settings/SettingsSearch.svelte';
	import ThemeToggle from '$core/settings/ThemeToggle.svelte';
	import { fallbackFor } from '$core/settings/catalogue';
	import { sectionLabel, sectionLabelFromPath, subpageFromPath } from '$core/settings/data';
	import { reveal } from '$core/settings/reveal';
	import { settingsPageTitle } from '$core/settings/pageTitle.svelte';
	import Ceremonies from '$core/settings/ceremonies/Ceremonies.svelte';
	import { settingsDraft } from '$core/stores/settingsDraft.svelte';
	import { ensureAccountData } from '$core/stores/accountData';
	import { auth } from '$core/stores/auth.svelte';
	import { m } from '$paraglide/messages.js';

	let { children, data } = $props();

	const title = $derived(settingsPageTitle.value ?? sectionLabelFromPath(page.url.pathname));
	const crumb = $derived.by(() => {
		if (settingsPageTitle.crumb) return settingsPageTitle.crumb;
		const parent = subpageFromPath(page.url.pathname)?.parent;
		return parent && { label: sectionLabel(parent), href: `/u/${page.params.slot ?? '0'}/settings/${parent}` };
	});

	let scrollRef: HTMLElement | undefined = $state();
	let scrolled = $state(false);
	let stopReveal = () => {};

	$effect(() => () => stopReveal());

	$effect(() => {
		const accountId = data.accountId;
		if (!accountId || !auth.canEnterApp) return;
		settingsDraft.setAccount(accountId);
		ensureAccountData(accountId);
		void settingsDraft.hydrate();
	});

	$effect(() => {
		void page.url.pathname;
		scrollRef?.scrollTo({ top: 0 });
	});

	beforeNavigate(({ shallow }) => {
		if (shallow) return;
		settingsDraft.flushPending();
	});

	afterNavigate(({ shallow }) => {
		if (shallow) return;
		stopReveal();
		const target = decodeURIComponent(page.url.hash.slice(1));
		if (target && scrollRef) stopReveal = reveal(scrollRef, target, fallbackFor(target));
		if (page.url.searchParams.get('ceremony') !== 'recovery') return;
		settingsDraft.launch('recovery');
		void goto(page.url.pathname, { shallow: true, replace: true, state: {} });
	});
</script>

<div class="settings-app">
	<div class="settings-body">
		<SettingsNav />

		<div class="set-col">
			<header class="set-bar" class:scrolled>
				<div class="set-compact">
					<SettingsMenu />
					<span>{m.settings_nav_fallback()}</span>
					<ThemeToggle />
				</div>
				<SettingsSearch />
				<div class="autosave {settingsDraft.saveState}" aria-live="polite">
					{#if settingsDraft.saveState === 'saving'}
						<Spinner size={15} /><span class="as-tx">{m.settings_autosave_saving()}</span>
					{:else if settingsDraft.saveState === 'saved'}
						<Icon icon="check" size={14} /><span class="as-tx">{m.settings_autosave_saved()}</span>
					{:else if settingsDraft.saveState === 'error'}
						<Icon icon="error" size={14} /><span class="as-tx">{m.settings_autosave_failed()}</span>
						<Button
							variant="link"
							class="as-retry"
							aria-label="{m.settings_autosave_failed()}, {m.common_retry()}"
							onclick={settingsDraft.retrySave}>{m.common_retry()}</Button>
					{/if}
				</div>
			</header>

			<main class="set-scroll" bind:this={scrollRef} onscroll={() => (scrolled = (scrollRef?.scrollTop ?? 0) > 2)}>
				<div class="set-content">
					<div class="set-title">
						{#if crumb}<a href={crumb.href}><Icon icon="previous" size={14} />{crumb.label}</a>{/if}
						<h1 class:mono={!!settingsPageTitle.value && settingsPageTitle.mono}>{title}</h1>
					</div>
					{@render children()}
				</div>
			</main>
		</div>
	</div>
</div>

{#if settingsDraft.toast}
	<div class="set-toast" class:err={settingsDraft.toast.kind === 'error'}>
		{#if settingsDraft.toast.kind === 'error'}<Icon icon="error" size={16} />{:else}<Icon icon="selected" size={16} />{/if}
		{settingsDraft.toast.text}
	</div>
{/if}

<Ceremonies
	active={settingsDraft.ceremony}
	twoFaMethod={settingsDraft.ceremonyTwoFaMethod}
	onClose={settingsDraft.close}
	onComplete={settingsDraft.complete}
/>
