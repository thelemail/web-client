<script lang="ts">
	import SecHead from '../SecHead.svelte';
	import SettingsGate from '../SettingsGate.svelte';
	import Row from '../Row.svelte';
	import { Switch } from '$core/components/ui/switch';
	import Card from '../Card.svelte';
	import SendingIdentity from './SendingIdentity.svelte';
	import type { SettingsState } from '../data';
	import { m } from '$paraglide/messages.js';

	interface Props {
		s: SettingsState;
		dirty?: boolean;
		save?: () => Promise<void>;
		onEdit?: () => void;
		set: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void;
	}

	let { s, set, dirty = $bindable(false), save = $bindable(async () => {}), onEdit }: Props = $props();
</script>

<SecHead desc={m.settings_sending_desc()} />

<SendingIdentity bind:dirty bind:save {onEdit} />

<Card title={m.settings_sending_before_title()}>
	<SettingsGate controls={['toggle', 'toggle', 'toggle']}>
		<Row
			id="confirm-external"
			t={m.settings_sending_confirm_external()}
			d={m.settings_sending_confirm_external_desc()}
		>
			{#snippet children(row)}
				<Switch
					bind:checked={() => s.confirmExternal, (v) => set('confirmExternal', v)}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
		<Row id="warn-subject" t={m.settings_sending_warn_subject()}>
			{#snippet children(row)}
				<Switch
					bind:checked={() => s.confirmSubject, (v) => set('confirmSubject', v)}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
		<Row
			id="warn-unencrypted"
			t={m.settings_sending_warn_unencrypted()}
			d={m.settings_sending_warn_unencrypted_desc()}
		>
			{#snippet children(row)}
				<Switch
					bind:checked={() => s.confirmUnencrypted, (v) => set('confirmUnencrypted', v)}
					aria-labelledby={row.labelId}
					aria-describedby={row.descId}
				/>
			{/snippet}
		</Row>
	</SettingsGate>
</Card>
