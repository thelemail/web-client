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
	import Rich from '$core/i18n/Rich.svelte';
	import { auth } from '$core/stores/session.svelte';
	import Card from '../Card.svelte';
	import Heading from '../Heading.svelte';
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
			if (next.prepared || (next.refreshDue && !next.replaceDue)) {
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
			await Promise.all([load(accountId), auth.loadProfile(accountId)]);
		} catch (err) {
			if (!isReauthenticationRequired(err)) removeError = securityActionError(err, m.offline_kit_remove_failed);
		} finally {
			removeBusy = false;
		}
	}

	const phase = $derived(status && auth.recoveryEnabled !== null ? kitState(status, auth.recoveryEnabled) : null);
	const unknown = $derived(failed || auth.recoveryState === 'error');

	function retry() {
		if (auth.recoveryState === 'error') void auth.loadProfile(accountId);
		void load(accountId);
	}
	const rows: Record<Exclude<OfflineKitState, 'none'>, { status?: () => string; desc: () => string; cta: () => string; kind: CeremonyKind }> = {
		phrase: { status: m.settings_security_on, desc: m.offline_kit_desc_phrase, cta: m.offline_kit_cta_make, kind: 'offlineKit' },
		offline: { status: m.offline_kit_status_offline, desc: m.offline_kit_desc_offline, cta: m.offline_kit_cta_replace, kind: 'offlineKit' },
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

{#snippet bold(t: string)}<b>{t}</b>{/snippet}

{#if phase === 'none'}
	<div class="recovery-hero" id="recovery">
		<div class="rh-left">
			<span class="rh-ic"><Icon icon="support" size={26} /></span>
		</div>
		<div class="rh-body">
			<div class="rh-eyebrow">{m.settings_security_recovery_recommended()}</div>
			<Heading class="rh-title">{m.settings_security_recovery_title()}</Heading>
			<p class="rh-desc">
				<Rich text={m.settings_security_recovery_desc_unset()} tags={{ b: bold }} />
			</p>
			<div class="rh-acts on-inverse">
				<Button variant="primary" onclick={() => launch('offlineKit')}>
					<Icon icon="passkey" size={15} />{m.settings_security_recovery_setup()}
				</Button>
			</div>
		</div>
		<span class="rh-flag"><Icon icon="warning" size={13} />{m.settings_security_recovery_not_set()}</span>
	</div>
{:else}
	<Card id="recovery">
		{#if unknown}
			<LoadState kind="error" label={m.settings_security_recovery_load_failed()} retrying={loading} onRetry={retry} />
		{:else if phase === null}
			<LoadState kind="loading" rows={1} label={m.settings_security_recovery_checking()} />
		{/if}
		{#if phase !== null}
			{@const row = rows[phase]}
			<CeremonyRow
				icon="support"
				title={m.settings_security_recovery_title()}
				status={row.status?.()}
				statusKind={phase === 'checked' || phase === 'phrase' ? 'ok' : 'neutral'}
				desc={row.desc()}
				cta={row.cta()}
				onLaunch={() => launch(row.kind, { replacing: true })}
			/>
			{#if phase !== 'phrase'}
				<Row t={m.offline_kit_manage()} d={m.offline_kit_manage_desc()}>
					{#if phase !== 'replace' && phase !== 'offline'}
						<Button variant="neutral" size="sm" onclick={() => launch('offlineKit', { replacing: true })}>{m.offline_kit_cta_replace()}</Button>
					{/if}
					<Button variant="danger" size="sm" onclick={() => (removing = true)}>
						<Icon icon="trash" size={14} />{m.common_remove()}
					</Button>
				</Row>
			{/if}
		{/if}
	</Card>
{/if}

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
