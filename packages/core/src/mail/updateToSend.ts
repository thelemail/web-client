import { appUpdate } from '$core/stores/appUpdate.svelte';

export function updatesInApp(): boolean {
	return appUpdate.supported;
}

export function updateToSend(): void {
	if (appUpdate.supported) {
		void appUpdate.check();
		return;
	}
	if (typeof window !== 'undefined') window.location.reload();
}
