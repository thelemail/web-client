<script lang="ts">
	import { NavItem } from '$core/components/ui/nav-item';
	import { page } from '$app/state';
	import { platform } from '$platform';
	import { productLaunched } from '$core/products';
	import { sectionIdFromPath, visibleGroups, type SectionId } from './data';
	import { gestures } from './sectionMotion';
	import type { Gesture } from '$core/icons/motion';

	let { onpick }: { onpick?: () => void } = $props();

	const uid = $props.id();
	const groups = visibleGroups({ ...platform, calendar: productLaunched('calendar') });
	const motion: Partial<Record<SectionId, Gesture>> = gestures;

	const slot = $derived(page.params.slot ?? '0');
	const current = $derived(sectionIdFromPath(page.url.pathname));
</script>

{#each groups as group (group.id)}
	<div class="nav-group">
		<h2 id="{uid}-{group.id}">{group.label()}</h2>
		<ul aria-labelledby="{uid}-{group.id}">
			{#each group.sections as sec (sec.id)}
				<li>
					<NavItem
						size="lg"
						icon={sec.icon}
						gesture={motion[sec.id]}
						label={sec.label()}
						active={current === sec.id}
						href={`/u/${slot}/settings/${sec.id}`}
						onclick={onpick}
					/>
				</li>
			{/each}
		</ul>
	</div>
{/each}
