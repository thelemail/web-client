import type { PqOutdatedSession, SessionInfo } from '$core/api/types';

export interface OutdatedDevice extends PqOutdatedSession {
	lastUsedAt?: string;
}

export function outdatedDevices(
	outdated: PqOutdatedSession[],
	sessions: SessionInfo[] | null
): { others: OutdatedDevice[]; thisDevice: boolean } {
	const byId = new Map((sessions ?? []).map((s) => [s.id, s]));
	const others: OutdatedDevice[] = [];
	let thisDevice = false;
	for (const o of outdated) {
		const s = byId.get(o.id);
		if (s?.current) {
			thisDevice = true;
			continue;
		}
		others.push(s?.lastUsedAt ? { ...o, lastUsedAt: s.lastUsedAt } : { ...o });
	}
	const at = (d: OutdatedDevice) => (d.lastUsedAt ? Date.parse(d.lastUsedAt) : 0);
	others.sort((a, b) => at(b) - at(a));
	return { others, thisDevice };
}
