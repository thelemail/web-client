<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import { onMount } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { faMagnifyingGlass } from '@fortawesome/pro-regular-svg-icons';
	import { searchRuntime } from '$core/search/lazy';
	import { mailSearch } from '$core/stores/search.svelte';

	let offered = $state(false);
	let busy = $state(false);
	let failed = $state(false);

	onMount(() => searchRuntime.subscribeOffer(() => (offered = searchRuntime.offered)));

	async function enable() {
		busy = true;
		failed = false;
		try {
			await searchRuntime.enable();
			mailSearch.refresh();
		} catch {
			failed = true;
		} finally {
			busy = false;
		}
	}
</script>

{#if offered}
	<div class="sysalerts" role="region" aria-label={m.mail_search_offer_title()}>
		<div class="sysalert" class:sa-info={!failed} class:sa-warning={failed}>
			<span class="sa-ic"><Icon icon={faMagnifyingGlass} size={15} /></span>
			<span class="sa-tx">
				<span class="sa-h">{m.mail_search_offer_title()}</span>
				<span class="sa-d">{failed ? m.settings_search_action_failed() : m.mail_search_offer_body()}</span>
			</span>
			<span class="sa-acts">
				<Button variant="neutral" size="sm" class="sa-act" disabled={busy} onclick={() => void searchRuntime.decline()}>{m.mail_search_offer_dismiss()}</Button>
				<Button variant="primary" size="sm" class="sa-act" {busy} onclick={enable}>{m.mail_search_offer_enable()}</Button>
			</span>
		</div>
	</div>
{/if}
