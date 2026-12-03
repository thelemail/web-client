import { describe, expect, it } from 'vitest';
import type { SessionInfo } from '$core/api/types';
import { outdatedDevices } from './outdatedDevices';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({ id, client: 'web', createdAt: '2026-11-01T00:00:00Z', current: false, ...over });

describe('outdatedDevices', () => {
	it('leaves this device out of the list and says so', () => {
		const got = outdatedDevices(
			[
				{ id: 'a', app: 'web', version: '0.51.0' },
				{ id: 'b', app: 'ios', version: '0.9.0' }
			],
			[session('a', { current: true }), session('b', { lastUsedAt: '2026-11-30T10:00:00Z' })]
		);
		expect(got.thisDevice).toBe(true);
		expect(got.others).toEqual([{ id: 'b', app: 'ios', version: '0.9.0', lastUsedAt: '2026-11-30T10:00:00Z' }]);
	});

	it('orders by last activity and keeps devices the session list does not know', () => {
		const got = outdatedDevices(
			[
				{ id: 'old', app: 'desktop' },
				{ id: 'new', app: 'android' },
				{ id: 'gone', app: 'web' }
			],
			[session('old', { lastUsedAt: '2026-11-01T00:00:00Z' }), session('new', { lastUsedAt: '2026-12-01T00:00:00Z' })]
		);
		expect(got.others.map((d) => d.id)).toEqual(['new', 'old', 'gone']);
		expect(got.thisDevice).toBe(false);
	});

	it('still lists every device before the session list loads', () => {
		expect(outdatedDevices([{ id: 'a', app: 'web' }], null)).toEqual({ others: [{ id: 'a', app: 'web' }], thisDevice: false });
	});
});
