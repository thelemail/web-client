<script lang="ts">
	import { goto } from '$app/navigation';
	import LoginFlow from '$core/auth/LoginFlow.svelte';
	import { requestPersistence } from '$core/auth/storage-persistence';
	import { hasPendingAuthorize, otherAccountUrl, setAuthorizeAccount } from '$core/producthandoff/pending';
	import { clearRecoveryDeferral } from '$core/recovery/deferral';
	import { recoveryPath } from '$core/recovery/gate';
	import { auth } from '$core/stores/session.svelte';
	import { accounts } from '$core/stores/accounts.svelte';

	async function intercept(identifier: string): Promise<boolean> {
		const url = otherAccountUrl(identifier);
		if (!url) return false;
		window.location.assign(url);
		return true;
	}

	async function afterSignIn(slot: number) {
		const accountId = accounts.bySlot(slot)?.accountId;
		if (accountId) clearRecoveryDeferral(accountId);
		await requestPersistence();
		if (!hasPendingAuthorize()) {
			await goto(auth.recoveryEnabled === false ? recoveryPath(slot) : `/u/${slot}`);
			return;
		}
		if (accountId) setAuthorizeAccount(accountId);
		await goto('/authorize');
	}
</script>

<LoginFlow {afterSignIn} {intercept} />
