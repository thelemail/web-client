<script lang="ts">
	import { Badge } from '$core/components/ui/badge';
	import Icon from '$core/components/Icon.svelte';
	import { Avatar } from '$core/components/ui/avatar';
	import { Button } from '$core/components/ui/button';
	import * as ToggleGroup from '$core/components/ui/toggle-group';
	import { m } from '$paraglide/messages.js';
	import { BOOKING_DAYS } from '../fixtures';
	import { cal } from '../state.svelte';

	const day = $derived(BOOKING_DAYS[cal.bookingDay]);
</script>

<div class="chrome">
	<div class="chrome-bar">
		<span class="dots"><i></i><i></i><i></i></span>
		<span class="url"><Icon icon="secure" size={12} />thelema.co/book/consultation</span>
	</div>
	<div class="bkpage">
		<div class="bk-head">
			<Avatar initials="TC" size={46} bg="var(--pine-100)" fg="var(--pine-700)" />
			<div>
				<div class="bk-t">{m.cal_bkprev_title()}</div>
				<div class="bk-s">{m.cal_bkprev_desc()}</div>
				<div class="bk-meta">
					<Badge icon="snoozed">{m.cal_bkprev_duration()}</Badge>
					<Badge icon="video">{m.cal_bkprev_link_note()}</Badge>
					<Badge icon="at">bookings@thelema.co</Badge>
				</div>
			</div>
		</div>
		<div class="bk-body">
			<div>
				<ToggleGroup.Root
					type="single"
					class="bk-days"
					bind:value={() => String(cal.bookingDay), (value) => value && cal.pickBookingDay(Number(value))}
				>
					{#each BOOKING_DAYS as entry, i (entry.num)}
						<ToggleGroup.Item value={String(i)} class={['bk-day', !entry.free && 'full']}>
							<span class="bd1">{entry.dow}</span>
							<span class="bd2">{entry.num}</span>
							<span class="bd3">{entry.free ? m.cal_bkprev_open({ count: entry.free }) : m.cal_bkprev_full()}</span>
						</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
				<ToggleGroup.Root
					type="single"
					class="bk-slots"
					bind:value={() => String(cal.bookingSlot ?? ''), (value) => value && (cal.bookingSlot = Number(value))}
				>
					{#each day.slots as slot, i (slot)}
						<ToggleGroup.Item value={String(i)} class="bk-slot">{slot}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
				<div class="bk-note bk-zone">{m.cal_bkprev_zone({ note: day.note })}</div>
			</div>
			<div class="bk-side">
				<div class="bk-seal">
					<span class="wax"></span>
					<div>
						<div class="bs-t">{m.cal_bkprev_hosted()}</div>
						<div class="bs-s">{m.cal_bkprev_hosted_desc()}</div>
					</div>
				</div>
				<div class="bk-note">
					<b>{m.cal_bkprev_notice_title()}</b><br />{m.cal_bkprev_notice_body()}
				</div>
				<div class="bk-note">
					<b>{m.cal_bkprev_fallback_title()}</b><br />{m.cal_bkprev_fallback_body()}
				</div>
				<Button variant="primary" block onclick={() => cal.confirmBooking()}>{cal.bookingCta}</Button>
			</div>
		</div>
	</div>
</div>
