<script lang="ts">
	import { page } from '$app/state';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import { m } from '$paraglide/messages.js';
	import Card from '../Card.svelte';
	import Row from '../Row.svelte';
	import SecHead from '../SecHead.svelte';
	import KeysCard from '../security/KeysCard.svelte';
	import ContactKeysCard from '../security/ContactKeysCard.svelte';
	import PrivacyCard from '../security/PrivacyCard.svelte';
	import type { CeremonyKind, SettingsState } from '../data';

	interface Props {
		s: SettingsState;
		set: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void;
		launch: (k: CeremonyKind) => void;
	}

	let { s, set, launch }: Props = $props();
</script>

<SecHead desc={m.settings_privacy_desc()} />

<PrivacyCard {s} {set} />

<Card title={m.settings_privacy_unwanted()}>
	<Row id="blocked-senders" t={m.settings_nav_blocked()} d={m.settings_privacy_blocked_desc()}>
		<Button variant="neutral" size="sm" href={`/u/${page.params.slot ?? '0'}/settings/blocked`}>
			{m.settings_manage()}<Icon icon="next" size={14} />
		</Button>
	</Row>
</Card>

<KeysCard {launch} />
<ContactKeysCard />
