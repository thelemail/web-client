<script lang="ts">
	import type { IconName } from '$core/icons/liaison';
	import Icon from '$core/components/Icon.svelte';

	interface Props {
		icon?: IconName;
		label: string;
		onClick?: () => void;
	}

	let { icon = 'add', label, onClick }: Props = $props();
</script>

<button type="button" class="addrow" onclick={onClick}>
	<Icon {icon} size={16} />{label}
</button>
