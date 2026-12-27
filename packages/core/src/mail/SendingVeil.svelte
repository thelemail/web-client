<script lang="ts">
	import { m } from '$paraglide/messages.js';
	import { Spinner } from '$core/components/ui/spinner';
</script>

<div class="send-veil" aria-live="polite" aria-busy="true">
	<Spinner size={34} class="sv-spinner" />
	<div class="sv-t">{m.mail_sending_title()}</div>
	<div class="sv-d">{m.mail_sending_detail()}</div>
</div>
