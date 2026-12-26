<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import SecHead from '../SecHead.svelte';
	import RecoveryHero from '../security/RecoveryHero.svelte';
	import SignInCard from '../security/SignInCard.svelte';
	import SessionsCard from '../security/SessionsCard.svelte';
	import SecurityLog from '../security/SecurityLog.svelte';
	import AccountOriginCard from '../security/AccountOriginCard.svelte';
	import { auth } from '$core/stores/session.svelte';
	import type { CeremonyKind, TwoFaSetupMethod } from '../data';

	interface Props {
		launch: (k: CeremonyKind, opts?: { method?: TwoFaSetupMethod }) => void;
	}

	let { launch }: Props = $props();
</script>

<SecHead desc={m.settings_signin_desc()} />

{#if auth.mailOnlyFor(auth.accountId)}
	<AccountOriginCard />
{:else}
	<RecoveryHero {launch} />
	<SignInCard {launch} />
	<SessionsCard />
	<SecurityLog />
{/if}
