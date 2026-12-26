<script lang="ts">
	import { Badge, type BadgeTone } from '$core/components/ui/badge';
	import {
		faCheck,
		faClock,
		faTriangleExclamation,
		faXmark
	} from '@fortawesome/pro-regular-svg-icons';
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
		kind === 'ok' ? faCheck : kind === 'warn' ? faTriangleExclamation : kind === 'pending' ? faClock : faXmark
	);
</script>

<Badge class="dns-chip" tone={tones[kind]} icon={glyph}>{label}</Badge>
