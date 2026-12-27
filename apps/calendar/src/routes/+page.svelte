<script lang="ts">
	import AuthShell from '$core/auth/AuthShell.svelte';
	import AuthStep from '$core/auth/AuthStep.svelte';
	import AuthPrimary from '$core/auth/AuthPrimary.svelte';
	import { appOrigin } from '$core/products';
	import { m } from '$paraglide/messages.js';
</script>

<AuthShell>
	<AuthStep title={m.cal_app_open_title()} lede={m.cal_app_open_desc()} gate="closed">
		<AuthPrimary href={appOrigin()}>{m.cal_app_go_to_thelemail()}</AuthPrimary>
	</AuthStep>
</AuthShell>
