<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import Security from '$core/settings/sections/Security.svelte';
	import { settingsDraft } from '$core/stores/settingsDraft.svelte';
</script>

<svelte:head><title>{m.settings_page_title({ page: m.settings_nav_signin() })}</title></svelte:head>

<Security launch={settingsDraft.launch} />
