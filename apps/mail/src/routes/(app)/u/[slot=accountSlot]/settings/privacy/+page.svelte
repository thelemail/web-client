<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import Privacy from '$core/settings/sections/Privacy.svelte';
	import { settingsDraft } from '$core/stores/settingsDraft.svelte';
</script>

<svelte:head><title>{m.settings_page_title({ page: m.settings_nav_privacy() })}</title></svelte:head>

<Privacy s={settingsDraft.s} set={settingsDraft.set} launch={settingsDraft.launch} />
