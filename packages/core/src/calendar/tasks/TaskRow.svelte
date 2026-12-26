<script lang="ts">
	import Icon from '$core/components/Icon.svelte';
	import { Checkbox } from '$core/components/ui/checkbox';
	import { m } from '$paraglide/messages.js';
	import { cal, type TaskRowView } from '../state.svelte';

	interface Props {
		task: TaskRowView;
	}

	let { task }: Props = $props();
</script>

<div class="tkrow" class:boxed={task.boxed} class:done={task.done} style:--c={task.color}>
	<span class="tkr-bar"></span>
	<Checkbox
		id="task-{task.id}"
		checked={task.done}
		aria-label={m.cal_task_complete_aria({ title: task.title })}
		onCheckedChange={() => cal.toggleTask(task.entry)}
	/>
	<div class="tkr-main">
		<button
			type="button"
			class="tkr-t"
			onclick={() => cal.openEditor({ mode: 'edit', item: task.entry.item })}
		>
			{task.title}
		</button>
		<div class="tkr-meta">
			<span class="mchip" class:late={task.late}><Icon icon="snoozed" size={12} />{task.due}</span>
			{#if task.est}
				<span class="mchip"><Icon icon="hourglass" size={12} />{task.est}</span>
			{/if}
			<span class="mchip"><Icon icon="profile" size={12} />{task.owner}</span>
			{#if task.roll}
				<span class="mchip roll"><Icon icon="repeat" size={12} />{task.roll}</span>
			{/if}
			{#if task.fromMail}
				<span class="mchip"><Icon icon="inbox" size={12} />{m.cal_task_from_mail()}</span>
			{/if}
		</div>
	</div>
</div>
