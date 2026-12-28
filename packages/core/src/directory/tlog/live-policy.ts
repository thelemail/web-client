import type { LogEpoch } from './epochs';
import { TLOG_POLICY, type TlogRuntimePolicy } from './policy';

let accepted: TlogRuntimePolicy | null = null;

export function trustLogEpochs(epochs: LogEpoch[]): void {
	const current = epochs[epochs.length - 1];
	accepted = { ...current.policy, mode: TLOG_POLICY?.mode ?? 'enforce', epochs };
}

export function trustPinnedLog(): void {
	accepted = null;
}

export function logPolicy(): TlogRuntimePolicy | null {
	return accepted ?? TLOG_POLICY;
}
