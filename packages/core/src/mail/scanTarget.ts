import type { ScanTarget } from '$core/search/sync/store';

export interface Named {
	id: string;
	filename: string | null;
}

export function scanTarget(items: readonly Named[], id: string): ScanTarget {
	const at = items.findIndex((i) => i.id === id);
	const filename = at >= 0 ? items[at].filename || null : null;
	const nth = filename === null ? 0 : items.slice(0, at).filter((i) => i.filename === filename).length;
	return { attachmentId: id, filename, nth };
}
