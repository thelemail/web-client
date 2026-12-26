<script lang="ts">
	import { page } from '$app/state';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import Avatar from '$core/components/Avatar.svelte';
	import { initialsFor } from '$core/mail/initials';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';
	import Rich from '$core/i18n/Rich.svelte';
	import { currentStage } from './stage.svelte';
	import { m } from '$paraglide/messages.js';

	const stage = currentStage();
	const present = $derived(
		accounts.list.filter(
			(a) =>
				(auth.vaultUnlockedFor(a.accountId) || auth.hasPersistentFor(a.accountId)) &&
				!auth.sessionLost(a.accountId)
		)
	);
	let known = $state.raw<typeof present>([]);
	$effect.pre(() => {
		if (!stage?.signingIn) known = present;
	});
	const single = $derived(
		known.length === 1
			? [...known].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0]
			: null
	);
	const name = $derived(single ? (auth.fullNameFor(single.accountId)?.trim() ?? '') : '');
	const show = $derived(known.length > 0 && page.url.pathname !== '/' && page.url.pathname !== '/register');
</script>

{#snippet strong(t: string)}<strong>{t}</strong>{/snippet}

{#if show}
	<div class="sistrip">
		{#if single}
			<Avatar
				initials={initialsFor(name || null, single.email)}
				src={auth.avatarUrlFor(single.accountId)}
				fit="cover"
				size={32}
				bg="var(--pine-100)"
				fg="var(--pine-700)"
			/>
			<span class="si-tx" title={single.email}
				><Rich text={m.auth_signed_in_as({ email: single.email })} tags={{ b: strong }} /></span
			>
			<Button variant="link" href="/">{m.auth_signed_in_open_mailbox()}<Icon icon="arrow-right" size={15} /></Button>
		{:else}
			<span class="si-tx">{m.auth_signed_in_count({ count: known.length })}</span>
			<Button variant="link" href="/">{m.auth_signed_in_choose_account()}<Icon icon="arrow-right" size={15} /></Button>
		{/if}
	</div>
{/if}
