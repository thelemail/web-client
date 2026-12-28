// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyLevel } from './state';

const held = vi.hoisted(() => ({
	current: 'missing' as PolicyLevel,
	afterRefresh: null as PolicyLevel | null,
	resetRequired: false,
	refreshes: 0,
	get accepted() {
		return held.current === 'missing' ? null : {};
	},
	checkedWithin: () => true,
	level() {
		return held.current;
	},
	async load() {},
	async refresh() {
		held.refreshes++;
		if (!held.afterRefresh) throw new Error('offline');
		held.current = held.afterRefresh;
	}
}));

vi.mock('./anchor', () => ({ POLICY_ENABLED: true }));
vi.mock('./setup', () => ({ createPolicyClient: () => held }));

async function codeOf(cmd: string): Promise<string> {
	vi.resetModules();
	const { requirePolicy } = await import('./live');
	return requirePolicy(cmd).then(
		() => '',
		(e: Error) => e.message
	);
}

beforeEach(() => {
	Object.assign(held, { current: 'current', afterRefresh: null, resetRequired: false, refreshes: 0 });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('keystore commands under the policy', () => {
	it.each([
		['current', '', ''],
		['keys_paused', '', 'crypto_key_changes_paused'],
		['sends_paused', 'crypto_sending_paused', 'crypto_key_changes_paused'],
		['missing', 'crypto_sending_paused', 'crypto_key_changes_paused']
	] as const)('%s', async (level, send, keyChange) => {
		held.current = level;
		expect(await codeOf('encryptToKeys')).toBe(send);
		expect(await codeOf('prepareKeyRotation')).toBe(keyChange);
		for (const cmd of ['decrypt', 'encrypt', 'opaquePasswordChangeStart', 'opaquePrepareCredentialReset']) expect(await codeOf(cmd)).toBe('');
	});

	it('asks for a newer policy before it refuses', async () => {
		held.current = 'sends_paused';
		held.afterRefresh = 'current';
		expect(await codeOf('encryptToKeys')).toBe('');
		expect(held.refreshes).toBe(1);
	});

	it('sends nothing until the person accepts a new root', async () => {
		held.resetRequired = true;
		expect(await codeOf('encryptToKeys')).toBe('crypto_trust_reset_required');
		expect(await codeOf('decrypt')).toBe('');
	});

	it('denies writes until the stored policy is read', async () => {
		held.current = 'missing';
		vi.resetModules();
		const { requirePolicy } = await import('./live');
		const { canCreate, canDecrypt } = await import('../keystore/registry');
		expect(canCreate('mail-pq-v1')).toBe(false);
		expect(canDecrypt('mail-pq-v1')).toBe(true);
		await requirePolicy('encrypt');
		expect(canCreate('mail-pq-v1')).toBe(true);
	});
});
