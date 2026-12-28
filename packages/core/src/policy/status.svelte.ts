import { platform } from '$platform';
import { POLICY_ENABLED } from './anchor';
import { acceptNewTrustRoot, onPolicyChange, policyStatus, refreshPolicy, type PolicyStatus } from './live';
import { REFRESH_EVERY_MS } from './state';

const RECHECK_MS = 60_000;
const VISIBLE_AGE_MS = 60_000;
const START_WAIT_MS = 4_000;

const enabled = POLICY_ENABLED && !platform.keystoreChannel;

class PolicyMonitor {
	status = $state<PolicyStatus>('off');
	readonly resetRequired = $derived(this.status === 'reset_required');
	readonly keyChangesPaused = $derived(this.status === 'keys_paused' || this.status === 'sends_paused' || this.status === 'missing');

	async read(): Promise<void> {
		this.status = await policyStatus();
	}

	async refresh(maxAgeMs = 0): Promise<void> {
		this.status = await refreshPolicy(maxAgeMs);
	}

	async acceptNewRoot(): Promise<boolean> {
		this.status = await acceptNewTrustRoot();
		return this.status === 'current';
	}
}

export const policyMonitor = new PolicyMonitor();

export async function policyReady(): Promise<void> {
	if (!enabled) return;
	try {
		await policyMonitor.read();
		if (policyMonitor.status !== 'missing') return;
		await Promise.race([policyMonitor.refresh(), new Promise((resolve) => setTimeout(resolve, START_WAIT_MS))]);
	} catch (e) {
		console.warn('crypto policy unavailable', e);
	}
}

export function keepPolicyFresh(): () => void {
	if (!enabled) return () => {};
	const run = (maxAgeMs: number) => {
		if (document.visibilityState !== 'visible') return;
		policyMonitor.refresh(maxAgeMs).catch((e: unknown) => console.warn('crypto policy unavailable', e));
	};
	const read = () => void policyMonitor.read().catch(() => {});
	const onVisible = () => run(VISIBLE_AGE_MS);
	run(VISIBLE_AGE_MS);
	const stop = onPolicyChange(read);
	const refreshing = setInterval(() => run(REFRESH_EVERY_MS - RECHECK_MS), REFRESH_EVERY_MS);
	const reading = setInterval(read, RECHECK_MS);
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		stop();
		clearInterval(refreshing);
		clearInterval(reading);
		document.removeEventListener('visibilitychange', onVisible);
	};
}
