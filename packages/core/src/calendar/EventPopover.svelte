<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import Avatar from '$core/components/Avatar.svelte';
	import * as Popover from '$core/components/ui/popover';
	import { m } from '$paraglide/messages.js';
	import DisclosureBoundary from './DisclosureBoundary.svelte';
	import type { Partstat } from './model';
	import { cal } from './state.svelte';
	import { calendarStore } from './store.svelte';
	import type { Selection } from './types';

	interface Props {
		selection: Selection;
		onClose: () => void;
	}

	let { selection, onClose }: Props = $props();

	const RSVP = $derived<{ value: Partstat; label: string; icon: IconName }[]>([
		{ value: 'accepted', label: m.cal_rsvp_yes(), icon: 'check' },
		{ value: 'tentative', label: m.cal_rsvp_maybe(), icon: 'error' },
		{ value: 'declined', label: m.cal_rsvp_no(), icon: 'close' }
	]);

	function edit() {
		onClose();
		if (selection.occ.item.rrule) {
			cal.requestScope({ occ: selection.occ, action: 'edit' });
			return;
		}
		cal.openEditor({ mode: 'edit', occ: selection.occ, item: selection.occ.item });
	}

	function duplicate() {
		onClose();
		cal.openEditor({ mode: 'duplicate', occ: selection.occ, item: selection.occ.item });
	}

	async function remove() {
		onClose();
		if (selection.occ.item.rrule) {
			cal.requestScope({ occ: selection.occ, action: 'delete' });
			return;
		}
		await calendarStore.deleteItem(selection.occ.item.id);
		cal.notify(m.cal_pop_deleted({ title: selection.title }));
	}

	function history() {
		onClose();
		cal.openHistory(selection.occ.item.id);
	}

	async function respond(value: Partstat) {
		onClose();
		await cal.setPartstat(selection.occ, value);
	}
</script>

<Popover.Content class="cal-surface cal-pop" align="start" side="right" sideOffset={10}>
	<div class="evpop-top">
		<div class="grow"></div>
		{#if selection.canEdit}
			<Button variant="ghost" size="icon-sm" aria-label={m.common_edit()} onclick={edit}>
				<Icon icon="compose" size={17} />
			</Button>
			<Button variant="ghost" size="icon-sm" aria-label={m.cal_pop_duplicate_aria()} onclick={duplicate}>
				<Icon icon="copy" size={17} />
			</Button>
			<Button variant="ghostDanger" size="icon-sm" aria-label={m.common_delete()} onclick={remove}>
				<Icon icon="trash" size={17} />
			</Button>
		{/if}
		<Button variant="ghost" size="icon-sm" aria-label={m.common_close()} onclick={onClose}>
			<Icon icon="close" size={17} />
		</Button>
	</div>
	<div class="evpop-body">
		<div class="evpop-h">
			<span class="evpop-swatch" style:--c={selection.color}></span>
			<div>
				<div class="evpop-tt">{selection.title}</div>
				<div class="evpop-when">{selection.whenLong}</div>
			</div>
		</div>
		<div class="evpop-rows">
			{#if selection.loc}
				<div class="evpop-row">
					<Icon icon="location" size={17} />
					<div class="er-main">{selection.loc}</div>
				</div>
			{/if}
			{#if selection.video}
				<div class="evpop-row">
					<Icon icon="video" size={17} />
					<div class="er-main">
						<a href={selection.video} target="_blank" rel="noreferrer">{selection.video}</a>
					</div>
				</div>
			{/if}
			{#if selection.notes}
				<div class="evpop-row">
					<Icon icon="notebook" size={17} />
					<div class="er-main evpop-notes">{selection.notes}</div>
				</div>
			{/if}
			{#if selection.thread}
				<div class="evpop-row">
					<Icon icon="inbox" size={17} />
					<div class="er-main">
						{selection.thread}
						<div class="er-sub">{m.cal_pop_thread_note()}</div>
					</div>
				</div>
			{/if}
			<div class="evpop-row">
				<Icon icon="calendar-days" size={17} />
				<div class="er-main">
					{selection.calName}
					<div class="er-sub">{selection.organizer}</div>
				</div>
			</div>
			{#if selection.guests}
				<div class="evpop-row">
					<Icon icon="team" size={17} />
					<div class="er-main">
						<div class="evpop-guests">
							{#each selection.guests as guest (guest.name + guest.sub)}
								<div class="evpop-guest">
									<Avatar initials={guest.init} size={26} bg={guest.bg} fg={guest.fg} />
									<span class="eg-tx">
										<span class="eg-nm">{guest.name}</span>
										<span class="gsub">{guest.sub}</span>
									</span>
								</div>
							{/each}
						</div>
					</div>
				</div>
			{/if}
			<DisclosureBoundary
				heading={m.cal_boundary_heading_device()}
				headingIcon="privacy"
				lines={selection.boundary}
			/>
			<div class="evpop-row">
				<Icon icon="history" size={17} />
				<div class="er-main">
					{selection.prov}
					<div class="er-sub">
						{selection.provSub}
						{#if selection.canEdit}
							<button type="button" class="evpop-hist" onclick={history}>{m.cal_pop_history()}</button>
						{/if}
					</div>
				</div>
			</div>
		</div>
		{#if selection.rsvp}
			<div class="evpop-rsvp" role="group" aria-label={m.cal_card_going()}>
				{#each RSVP as option (option.value)}
					<Button
						size="sm"
						variant={selection.myPartstat === option.value ? 'tonal' : 'neutral'}
						aria-pressed={selection.myPartstat === option.value}
						onclick={() => respond(option.value)}
					>
						<Icon icon={option.icon} size={14} />{option.label}
					</Button>
				{/each}
			</div>
		{/if}
	</div>
</Popover.Content>
