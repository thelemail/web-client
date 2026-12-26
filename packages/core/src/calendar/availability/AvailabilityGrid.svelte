<script lang="ts">
	import { i18n } from '$core/i18n/locale.svelte';
	import Icon from '$core/components/Icon.svelte';
	import { faShieldCheck, faTriangleExclamation } from '@fortawesome/pro-regular-svg-icons';
	import Avatar from '$core/components/Avatar.svelte';
	import { Button } from '$core/components/ui/button';
	import { paletteFor } from '$core/mail/avatarPalette';
	import { initialsFor } from '$core/mail/initials';
	import { m } from '$paraglide/messages.js';
	import { dateToInstant } from '../tz';
	import { cal } from '../state.svelte';
	import { availability } from './availability.svelte';
	import type { BoardDay, BoardLane } from './board';

	const TRUST_COPY: Record<string, () => string> = {
		signature_failed: () => m.cal_avail_trust_signature_failed(),
		key_mismatch: () => m.cal_avail_trust_key_mismatch(),
		key_unresolved: () => m.cal_avail_trust_key_unresolved(),
		signer_unknown: () => m.cal_avail_trust_signer_unknown(),
		unsigned: () => m.cal_avail_trust_unsigned()
	};

	const days = $derived.by<BoardDay[]>(() => {
		const range = cal.weekWindow;
		const today = cal.today;
		return range.dates.map((date, i) => {
			const start = dateToInstant(date, cal.timeZone).getTime();
			const next = range.dates[i + 1]
				? dateToInstant(range.dates[i + 1], cal.timeZone).getTime()
				: range.to.getTime();
			return {
				date,
				startMs: start,
				endMs: next,
				weekend: [0, 6].includes(new Date(start).getDay()),
				today: date === today
			};
		});
	});

	const board = $derived(availability.board(days));
	const unverified = $derived(board.counts.unverified);

	function laneLabel(lane: BoardLane): string {
		return lane.isMe ? m.cal_avail_lane_you({ name: lane.name }) : lane.name;
	}

	function blockLabel(lane: BoardLane, verified: boolean): string {
		const name = laneLabel(lane);
		return verified ? m.cal_avail_block_busy({ name }) : m.cal_avail_block_busy_unconfirmed({ name });
	}

	$effect(() => {
		const range = cal.weekWindow;
		void availability.load(range.from, range.to);
	});
</script>

<div class="avail">
	<div class="avail-head">
		<div class="avail-who"></div>
		{#each board.days as day (day.date)}
			<div class="avail-dh" class:is-today={day.today} class:is-weekend={day.weekend}>
				{new Date(day.startMs).toLocaleDateString(i18n.tag, { weekday: 'short', day: 'numeric' })}
			</div>
		{/each}
	</div>

	{#if availability.error}
		<div class="avail-note">
			<span>{availability.error}</span>
			<Button
				variant="neutral"
				size="sm"
				onclick={() => availability.load(cal.weekWindow.from, cal.weekWindow.to, true)}
			>
				{m.common_retry()}
			</Button>
		</div>
	{/if}

	{#each board.lanes as lane (lane.key)}
		<div class="avail-lane">
			<div class="avail-who">
				{#if lane.email}
					{@const palette = paletteFor(lane.email)}
					<Avatar
						initials={initialsFor(lane.name, lane.email)}
						size={24}
						bg={palette.bg}
						fg={palette.fg}
					/>
				{/if}
				<span class="avail-nm">
					<span class="an-t">{laneLabel(lane)}</span>
					{#if lane.email}<span class="an-s">{lane.email}</span>{/if}
				</span>
			</div>
			{#each board.days as day, i (day.date)}
				<div class="avail-day" class:is-weekend={day.weekend}>
					{#each lane.segments.filter((s) => s.dayIndex === i) as seg (seg.startMs)}
						<span
							class="avail-blk"
							class:unverified={!seg.verified}
							style:--start="{seg.left}%"
							style:--span="{Math.max(seg.width, 1.5)}%"
							role="img"
							aria-label={blockLabel(lane, seg.verified)}
						></span>
					{/each}
				</div>
			{/each}
		</div>
		{#if lane.worst && lane.worst !== 'verified'}
			<div class="avail-trust"><Icon icon={faTriangleExclamation} size={13} />{TRUST_COPY[lane.worst]?.()}</div>
		{/if}
	{/each}

	{#if !board.lanes.length && !availability.loading}
		<div class="avail-note">{m.cal_avail_nothing_published()}</div>
	{/if}

	<div class="avail-tally">
		{#if unverified > 0}
			<Icon icon={faTriangleExclamation} size={14} />
			{m.cal_avail_tally_partial({ verified: board.counts.verified, total: board.counts.total })}
		{:else if board.counts.total > 0}
			<Icon icon={faShieldCheck} size={14} />
			{m.cal_avail_tally_all()}
		{/if}
	</div>
</div>
