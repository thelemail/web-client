<script lang="ts">
	import Icon from '$core/components/Icon.svelte';

	interface Props {
		tone: 'private' | 'busy' | 'external';
		label: string;
	}

	let { tone, label }: Props = $props();

	const glyph = $derived(tone === 'private' ? 'secure' : tone === 'busy' ? 'eye' : 'domain');
</script>

<span class="pmode {tone}"><Icon icon={glyph} size={12} />{label}</span>
