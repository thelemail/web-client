<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import LoadState from '$core/components/LoadState.svelte';
	import { Button } from '$core/components/ui/button';
	import ConfirmDialog from '$core/mail/ConfirmDialog.svelte';
	import { Latest } from '$core/async/latest';
	import { getRecoveryKit, removeRecoveryKit, type RecoveryKitStatus } from '$core/api/recoveryKits';
	import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
	import { kitState, refreshKitIfDue, type OfflineKitState } from '$core/recovery/offline-kit';
	import { m } from '$paraglide/messages.js';
	import Card from '../Card.svelte';
	import CeremonyRow from '../CeremonyRow.svelte';
	import Row from '../Row.svelte';
	import type { CeremonyKind } from '../data';
	import { securityActionError } from './errors';
	import { fmtDate } from './format';
	import { securityActivity } from './activity.svelte';

	interface Props {
		accountId: string;
		version: string;
		launch: (k: CeremonyKind, opts?: { replacing?: boolean }) => void;
	}

	let { accountId, version, launch }: Props = $props();

	let status = $state.raw<RecoveryKitStatus | null>(null);
	let loading = $state(false);
	let failed = $state(false);
	let removing = $state(false);
	let removeBusy = $state(false);
	let removeError = $state<string | null>(null);
	const loads = new Latest();

	async function load(id: string) {
		const token = loads.begin();
		loading = true;
		try {
			let next = await getRecoveryKit(id);
			if (next.refreshDue && !next.replaceDue) {
				const refreshed = await refreshKitIfDue(id).catch((err) => {
					console.warn('offline kit: refresh failed', err);
					return false;
				});
				if (refreshed) next = await getRecoveryKit(id);
			}
			if (!loads.isCurrent(token)) return;
			status = next;
			failed = false;
		} catch (err) {
			if (!loads.isCurrent(token)) return;
			console.warn('offline kit: status failed', err);
			failed = true;
		} finally {
			if (loads.isCurrent(token)) loading = false;
		}
	}

	let shownFor: string | null = null;
	$effect(() => {
		void version;
		if (shownFor !== accountId) status = null;
		shownFor = accountId;
		void load(accountId);
		return () => loads.invalidate();
	});

	async function remove() {
		removeBusy = true;
		removeError = null;
		try {
			await removeRecoveryKit(accountId);
			removing = false;
			securityActivity.touch();
			await load(accountId);
		} catch (err) {
			if (!isReauthenticationRequired(err)) removeError = securityActionError(err, m.offline_kit_remove_failed);
		} finally {
			removeBusy = false;
		}
	}

	const phase = $derived(status && kitState(status));
	const rows: Record<Exclude<OfflineKitState, 'unavailable'>, { status?: () => string; desc: () => string; cta: () => string; kind: CeremonyKind }> = {
		none: { desc: m.offline_kit_desc_none, cta: m.offline_kit_cta_make, kind: 'offlineKit' },
		unchecked: { status: m.offline_kit_status_unchecked, desc: m.offline_kit_desc_unchecked, cta: m.offline_kit_cta_check, kind: 'offlineKitFile' },
		checked: {
			status: m.offline_kit_status_checked,
			desc: () => m.offline_kit_desc_checked({ date: fmtDate(status?.latest?.checkedAt) }),
			cta: m.offline_kit_cta_again,
			kind: 'offlineKitFile'
		},
		refresh: { status: m.offline_kit_status_refresh, desc: m.offline_kit_desc_refresh, cta: m.offline_kit_cta_refresh, kind: 'offlineKitFile' },
		replace: { status: m.offline_kit_status_replace, desc: m.offline_kit_desc_replace, cta: m.offline_kit_cta_replace, kind: 'offlineKit' }
	};
</script>

<Card id="offline-kit">
	{#if phase === null}
		{#if failed}
			<LoadState kind="error" label={m.offline_kit_load_failed()} retrying={loading} onRetry={() => void load(accountId)} />
		{:else}
			<LoadState kind="loading" rows={1} label={m.offline_kit_loading()} />
		{/if}
	{:else}
		{#if failed}
			<LoadState kind="error" label={m.offline_kit_load_failed()} retrying={loading} onRetry={() => void load(accountId)} />
		{/if}
		{#if phase === 'unavailable'}
			<Row t={m.offline_kit_title()} d={m.offline_kit_desc_unavailable()} />
		{:else}
			{@const row = rows[phase]}
			<CeremonyRow
				icon="archive"
				title={m.offline_kit_title()}
				status={row.status?.()}
				statusKind={phase === 'checked' ? 'ok' : 'neutral'}
				desc={row.desc()}
				cta={row.cta()}
				onLaunch={() => launch(row.kind, { replacing: phase !== 'none' })}
			/>
			{#if phase !== 'none'}
				<Row t={m.offline_kit_manage()} d={m.offline_kit_manage_desc()}>
					{#if phase !== 'replace'}
						<Button variant="neutral" size="sm" onclick={() => launch('offlineKit', { replacing: true })}>{m.offline_kit_cta_replace()}</Button>
					{/if}
					<Button variant="danger" size="sm" onclick={() => (removing = true)}>
						<Icon icon="trash" size={14} />{m.common_remove()}
					</Button>
				</Row>
			{/if}
		{/if}
	{/if}
</Card>

{#if removing}
	<ConfirmDialog
		icon="trash"
		tone="danger"
		title={m.offline_kit_remove_title()}
		confirmLabel={m.common_remove()}
		busy={removeBusy}
		error={removeError}
		onConfirm={remove}
		onClose={() => {
			removing = false;
			removeError = null;
		}}
	>
		{#snippet body()}<p class="dialog-p">{m.offline_kit_remove_body()}</p>{/snippet}
	</ConfirmDialog>
{/if}
