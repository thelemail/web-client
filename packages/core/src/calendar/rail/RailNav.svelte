<script lang="ts">
	import { NavItem } from '$core/components/ui/nav-item';
	import { m } from '$paraglide/messages.js';
	import { cal } from '../state.svelte';
</script>

<div class="rail-nav">
	<NavItem
		icon="team"
		label={m.cal_nav_agenda()}
		count={cal.agendaBadge}
		active={cal.view === 'agenda'}
		onclick={() => cal.goTo('agenda')}
	/>
	<NavItem
		icon="privacy"
		label={m.cal_nav_availability()}
		active={cal.view === 'avail'}
		onclick={() => cal.goTo('avail')}
	/>
	{#if import.meta.env.DEV}
		<NavItem
			icon="domain"
			label={m.cal_nav_booking()}
			active={cal.view === 'booking'}
			onclick={() => cal.goTo('booking')}
		/>
	{/if}
</div>
