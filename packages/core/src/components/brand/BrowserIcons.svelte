<script lang="ts">
	import svg from '$core/assets/favicon.svg?no-inline';
	import ico from '$core/assets/favicon.ico?no-inline';
	import touch from '$core/assets/apple-touch-icon.png?no-inline';
</script>

<svelte:head>
	<link rel="icon" href={ico} sizes="32x32" />
	<link rel="icon" href={svg} type="image/svg+xml" />
	<link rel="apple-touch-icon" href={touch} />
</svelte:head>
