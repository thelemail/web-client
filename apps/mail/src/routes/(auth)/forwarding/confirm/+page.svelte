<script lang="ts">
	import { page } from '$app/state';
	import { confirmForwarding } from '$core/api/readDelegations';
	import { ApiCallError } from '$core/api/types';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { advance } from '$core/auth/advance';
	import { m } from '$paraglide/messages.js';

	type Outcome = 'done' | 'already' | 'expired' | 'invalid' | 'unavailable' | 'error';

	const token = $derived(page.url.searchParams.get('token') ?? '');

	let working = $state(false);
	let outcome = $state<Outcome | null>(null);

	function outcomeFor(err: unknown): Outcome {
		if (!(err instanceof ApiCallError)) return 'error';
		switch (err.envelope?.error?.code) {
			case 'confirmation_link_expired':
				return 'expired';
			case 'confirmation_link_invalid':
			case 'invalid_request':
				return 'invalid';
			case 'forwarding_source_unavailable':
				return 'unavailable';
			default:
				return 'error';
		}
	}

	async function confirm() {
		if (working || !token) return;
		working = true;
		try {
			const res = await confirmForwarding(token);
			advance(() => (outcome = res.alreadyConfirmed ? 'already' : 'done'));
		} catch (err) {
			advance(() => (outcome = outcomeFor(err)));
		} finally {
			working = false;
		}
	}

	const terminal = $derived.by(() => {
		switch (outcome) {
			case 'done':
				return { title: m.auth_forwarding_confirm_done_title(), body: m.auth_forwarding_confirm_done_body() };
			case 'already':
				return { title: m.auth_forwarding_confirm_already_title(), body: m.auth_forwarding_confirm_already_body() };
			case 'expired':
				return { title: m.auth_forwarding_confirm_expired_title(), body: m.auth_forwarding_confirm_expired_body() };
			case 'invalid':
				return { title: m.auth_forwarding_confirm_invalid_title(), body: m.auth_forwarding_confirm_invalid_body() };
			case 'unavailable':
				return {
					title: m.auth_forwarding_confirm_unavailable_title(),
					body: m.auth_forwarding_confirm_unavailable_body()
				};
			default:
				return null;
		}
	});
</script>

<svelte:head>
	<title>{m.auth_forwarding_confirm_page_title()}</title>
</svelte:head>

{#if !token}
	<AuthStep title={m.auth_forwarding_confirm_missing_title()} lede={m.auth_forwarding_confirm_missing_body()} gate="closed" />
{:else if terminal}
	<AuthStep title={terminal.title} lede={terminal.body} gate={outcome === 'done' || outcome === 'already' ? 'open' : 'closed'} />
{:else}
	<AuthStep
		title={outcome === 'error' ? m.auth_forwarding_confirm_error_title() : m.auth_forwarding_confirm_title()}
		lede={outcome === 'error' ? m.auth_forwarding_confirm_error_body() : m.auth_forwarding_confirm_body()}
		gate="ajar"
	>
		<AuthPrimary busy={working} busyLabel={m.auth_forwarding_confirm_working()} onclick={confirm}>
			{outcome === 'error' ? m.common_retry() : m.auth_forwarding_confirm_button()}
		</AuthPrimary>
	</AuthStep>
{/if}
