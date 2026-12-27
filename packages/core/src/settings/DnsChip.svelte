<script lang="ts">
	import { Badge, type BadgeTone } from '$core/components/ui/badge';
	import type { DnsState } from './types';

	interface Props {
		kind: DnsState;
		label: string;
	}

	let { kind, label }: Props = $props();

	const tones = {
		ok: 'success',
		warn: 'warning',
		fail: 'danger',
		pending: 'neutral'
	} satisfies Record<DnsState, BadgeTone>;

	const glyph = $derived(
		kind === 'ok' ? 'check' : kind === 'warn' ? 'warning' : kind === 'pending' ? 'snoozed' : 'close'
	);
</script>

<Badge class="dns-chip" tone={tones[kind]} icon={glyph}>{label}</Badge>
