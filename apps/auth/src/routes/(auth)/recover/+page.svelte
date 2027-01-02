<script lang="ts">
	import { goto } from '$app/navigation';
	import RecoverFlow from '$core/auth/RecoverFlow.svelte';
	import { requestPersistence } from '$core/auth/storage-persistence';
	import { recoveryPath } from '$core/recovery/gate';
	import { auth } from '$core/stores/session.svelte';

	async function afterReset(slot: number) {
		await requestPersistence();
		await goto(auth.recoveryEnabled === false ? recoveryPath(slot) : `/u/${slot}/mail`);
	}
</script>

<RecoverFlow {afterReset} />
