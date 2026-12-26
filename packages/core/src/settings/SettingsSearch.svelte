<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Kbd } from '$core/components/ui/kbd';
	import { SearchField } from '$core/components/ui/search-field';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { platform } from '$platform';
	import { productLaunched } from '$core/products';
	import { accountSettings, MARK_READ_LABELS } from '$core/stores/accountSettings.svelte';
	import { settingsDraft } from '$core/stores/settingsDraft.svelte';
	import { THEME_META, theme } from '$core/stores/theme.svelte';
	import { m } from '$paraglide/messages.js';
	import art from '$core/assets/reading-glasses.svg?no-inline';
	import { catalogue, quickPicks, type Setting } from './catalogue';
	import { visibleGroups } from './data';
	import { find, pieces } from './find';

	const uid = $props.id();
	const listId = `${uid}-list`;
	const apple = /Mac|iPhone|iPad/.test(navigator.userAgent);

	const visible = new Set(
		visibleGroups({ ...platform, calendar: productLaunched('calendar') }).flatMap((g) => g.sections.map((s) => s.id))
	);
	const settings = $derived(catalogue(visible));

	let input: HTMLInputElement | null = $state(null);
	let box: HTMLElement | undefined = $state();
	let query = $state('');
	let open = $state(false);
	let selected = $state(0);

	const typed = $derived(query.trim());
	const results = $derived(typed ? find(typed, settings) : quickPicks(settings));
	const heading = $derived(typed ? m.settings_find_results({ count: results.length }) : m.settings_find_jump());
	const active = $derived(open && results.length > 0 ? `${uid}-${selected}` : undefined);

	const onOff = (on: boolean) => (on ? m.settings_security_on() : m.settings_off());

	function currentValue(id: string): string | undefined {
		if (id === 'theme') return THEME_META[theme.pref].label();
		if (accountSettings.status !== 'ready') return undefined;
		const s = settingsDraft.s;
		switch (id) {
			case 'mark-read':
				return MARK_READ_LABELS[s.markRead]();
			case 'reply-button':
				return s.replyDefault === 'all' ? m.settings_sending_reply_all() : m.settings_sending_reply();
			case 'confirm-external':
				return onOff(s.confirmExternal);
			case 'warn-subject':
				return onOff(s.confirmSubject);
			case 'warn-unencrypted':
				return onOff(s.confirmUnencrypted);
			case 'strip-tracking':
				return onOff(s.stripTrack);
			case 'spam-headers':
				return onOff(s.shareSpamHeaders);
			case 'time-format':
				return s.timeFmt === '24' ? m.settings_region_time_24h() : m.settings_region_time_12h();
			default:
				return undefined;
		}
	}

	function show() {
		open = true;
		selected = 0;
	}

	function move(step: number) {
		if (!open) return show();
		if (results.length === 0) return;
		selected = (selected + step + results.length) % results.length;
		document.getElementById(`${uid}-${selected}`)?.scrollIntoView({ block: 'nearest' });
	}

	function pick(setting: Setting | undefined) {
		if (!setting) return;
		open = false;
		query = '';
		void goto(`/u/${page.params.slot ?? '0'}/settings/${setting.page}#${setting.id}`);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.isComposing) return;
		if (e.key === 'ArrowDown') move(1);
		else if (e.key === 'ArrowUp') move(-1);
		else if (e.key === 'Enter' && open) pick(results[selected]);
		else if (e.key === 'Escape' && open) open = false;
		else return;
		e.preventDefault();
		e.stopPropagation();
	}

	function onshortcut(e: KeyboardEvent) {
		if (e.defaultPrevented || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
		const target = e.target as HTMLElement;
		const typing = target.isContentEditable || !!target.closest?.('input, textarea, select');
		const command = (apple ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k';
		const slash = e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey;
		if (!command && !slash) return;
		e.preventDefault();
		input?.focus();
		input?.select();
		show();
	}
</script>

<svelte:window onkeydown={onshortcut} />

<div
	class="set-find"
	bind:this={box}
	onfocusout={(e) => {
		if (!box?.contains(e.relatedTarget as Node | null)) open = false;
	}}
>
	<SearchField
		bind:ref={input}
		bind:value={query}
		size="lg"
		role="combobox"
		placeholder={m.settings_find_placeholder()}
		aria-label={m.settings_find_placeholder()}
		aria-expanded={open}
		aria-controls={listId}
		aria-activedescendant={active}
		aria-autocomplete="list"
		autocomplete="off"
		spellcheck="false"
		shortcut={apple ? '⌘ K' : 'Ctrl K'}
		clearLabel={m.mail_search_clear()}
		onfocus={show}
		onclick={() => (open = true)}
		oninput={show}
		{onkeydown}
	/>
	<div class="find-box" class:none={results.length === 0} hidden={!open}>
		{#if results.length > 0}<div class="find-head">{heading}</div>{/if}
		<div class="find-list" id={listId} role="listbox" aria-label={heading}>
			{#each results as setting, i (setting.id)}
				{@const now = currentValue(setting.id)}
				<!-- svelte-ignore a11y_click_events_have_key_events -->
				<div
					class="find-item"
					id="{uid}-{i}"
					role="option"
					tabindex="-1"
					aria-selected={selected === i}
					onpointermove={() => (selected = i)}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => pick(setting)}
				>
					<Icon icon={setting.icon} size={18} />
					<span class="find-tx">
						<b>{#each pieces(setting.title, typed) as piece, j (j)}{#if piece.hit}<mark>{piece.text}</mark>{:else}{piece.text}{/if}{/each}</b>
						<small>{setting.section}</small>
					</span>
					{#if now}<span class="find-now">{now}</span>{/if}
					<Icon icon="next" size={14} />
				</div>
			{/each}
		</div>
		{#if results.length === 0}
			<div class="find-none">
				<span class="find-art" style:--art="url({art})"></span>
				<div>
					<b>{m.settings_find_none()}</b>
					<p>{m.settings_find_none_hint()}</p>
				</div>
			</div>
		{:else}
			<div class="find-help" aria-hidden="true">
				<span><Kbd>↑↓</Kbd>{m.settings_find_navigate()}</span>
				<span><Kbd>↵</Kbd>{m.common_open()}</span>
				<span><Kbd>Esc</Kbd>{m.common_close()}</span>
			</div>
		{/if}
	</div>
	<span class="sr-only" role="status">
		{#if open && typed}{results.length > 0 ? heading : m.settings_find_none()}{/if}
	</span>
</div>
