import { logPolicy } from './live-policy';
import { SYNC_EVERY_MS } from './policy';

export async function syncLog(maxAgeMs: number): Promise<void> {
	const policy = logPolicy();
	if (!policy) return;
	try {
		const { logClient } = await import('./log-client');
		await logClient(policy).sync(maxAgeMs);
	} catch (e) {
		console.warn('transparency log sync failed', e);
	}
}

export function keepLogSynced(): () => void {
	if (!logPolicy()) return () => {};
	const run = () => {
		if (document.visibilityState === 'visible') void syncLog(SYNC_EVERY_MS - 1000);
	};
	run();
	const timer = setInterval(run, SYNC_EVERY_MS);
	document.addEventListener('visibilitychange', run);
	return () => {
		clearInterval(timer);
		document.removeEventListener('visibilitychange', run);
	};
}
