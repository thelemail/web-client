<script lang="ts">
	interface Props {
		initials: string;
		size?: number;
		bg?: string;
		fg?: string;
		src?: string | null;
		fit?: 'contain' | 'cover';
		imgBg?: string;
		class?: string;
	}

	let {
		initials,
		size = 30,
		bg = 'var(--pine-100)',
		fg = 'var(--pine-700)',
		src = null,
		fit = 'contain',
		imgBg,
		class: className = ''
	}: Props = $props();

	let failed = $state<string | null>(null);
	const showImage = $derived(!!src && failed !== src);
</script>

<span
	data-slot="avatar"
	class={['av', className]}
	data-fit={showImage ? fit : undefined}
	style:--avatar-size="{size}px"
	style:--avatar-bg={showImage && imgBg ? imgBg : bg}
	style:--avatar-fg={fg}
>
	{#if showImage && src}
		{#key src}
			<img {src} alt="" onerror={() => (failed = src)} />
		{/key}
	{:else}
		{initials}
	{/if}
</span>
