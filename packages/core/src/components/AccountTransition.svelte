<script lang="ts">
	import { Spinner } from '$core/components/ui/spinner';
	import { m } from '$paraglide/messages.js';
	import { accountTransition } from '$core/stores/accountTransition.svelte';
	import { delayed } from '$core/async/delayed.svelte';
	import Toast from '$core/components/Toast.svelte';

	const current = $derived(accountTransition.current);
	const status = delayed(() => current !== null, { minVisible: 0 });
</script>

{#if accountTransition.arrived && !current}
	<Toast text={m.handoff_tab_signed_in({ email: accountTransition.arrived })} />
{/if}

{#if current}
	<div class="acct-transition" aria-busy="true">
		{#if status.visible}
			<div class="at-status" role="status">
				<Spinner size={15} />
				<span>
					{current.kind === 'signout'
						? m.account_transition_signing_out()
						: current.address
							? m.account_transition_opening({ address: current.address })
							: m.account_transition_opening_plain()}
				</span>
			</div>
		{/if}
	</div>
{/if}

<style>
	.acct-transition {
		position: fixed;
		inset: 0;
		z-index: 200;
		display: flex;
		align-items: center;
		justify-content: center;
		background: var(--background);
	}
	.at-status {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-family: var(--font-sans);
		font-size: 13.5px;
		color: var(--fg-muted);
	}
</style>
