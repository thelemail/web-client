// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import raw from '$core/interop/vectors/recovery-kit-v2.json?raw';
import { ApiCallError } from '$core/api/types';
import type { RecoveryKitPackage, RecoveryKitStatus } from '$core/api/recoveryKits';
import type { RecoveryKitSummary } from '$core/keystore/protocol';
import { b64decode, b64encode, sha256 } from '$core/keystore/productkeys/encoding';
import { utf8 } from '$core/keystore/productkeys/canonical';

const api = vi.hoisted(() => ({
	getRecoveryKit: vi.fn(),
	getRecoveryKitPackage: vi.fn(),
	getRecoveryKitSources: vi.fn(),
	markRecoveryKitChecked: vi.fn(),
	putRecoveryKitPackage: vi.fn(),
	reserveRecoveryKit: vi.fn()
}));
const keystore = vi.hoisted(() => ({ checkRecoveryKit: vi.fn(), createRecoveryKit: vi.fn(), assembleRecoveryKit: vi.fn(), openRecoveryKit: vi.fn(), refreshRecoveryKit: vi.fn() }));

vi.mock('$core/api/recoveryKits', () => api);
vi.mock('$core/keystore/keystore-client', () => ({ keystore }));

import { checkKit } from '$core/keystore/recoverykit/kit';
import { RecoveryKitError } from '$core/keystore/recoverykit/errors';
import { checkWords, confirmSavedFile, kitState, refreshKitIfDue, storeKit } from './offline-kit';

const vectors = JSON.parse(raw) as { refresh: { amk: string; previous: string; sources: unknown; package?: string }[] };
const { amk, previous, package: refreshed, sources } = vectors.refresh.find((c) => c.package)!;
const first = utf8(previous);
const second = utf8(refreshed!);

async function stored(pkg: Uint8Array, checkedAt: string | null = null): Promise<RecoveryKitPackage> {
	const { manifest, head } = await checkKit(pkg, b64decode(amk));
	return {
		kitId: manifest.kitId,
		snapshotRevision: manifest.snapshotRevision,
		stateRevision: head.stateRevision,
		sha256: b64encode(await sha256(pkg)),
		sizeBytes: pkg.length,
		capturedAt: manifest.capturedAt,
		checkedAt
	};
}

const status = (s: Partial<RecoveryKitStatus>): RecoveryKitStatus => ({
	available: true,
	online: true,
	kitId: s.latest?.kitId ?? null,
	createdAt: null,
	latest: null,
	checked: null,
	refreshDue: false,
	replaceDue: false,
	managedCopies: 0,
	...s
});

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	keystore.checkRecoveryKit.mockImplementation(async ({ pkg }: { pkg: Uint8Array }) => {
		try {
			const c = await checkKit(pkg, b64decode(amk));
			return { ok: true, summary: { kitId: c.manifest.kitId, snapshotRevision: c.manifest.snapshotRevision, sha256: c.sha256 } };
		} catch (err) {
			return { ok: false, code: (err as RecoveryKitError).code };
		}
	});
});

describe('checking the saved file', () => {
	it('marks the kit checked when the saved file is the stored one', async () => {
		const latest = await stored(second);
		await confirmSavedFile('acc', latest, second);
		expect(api.markRecoveryKitChecked).toHaveBeenCalledWith('acc', latest.kitId, latest.snapshotRevision, await sha256(second));
	});

	it.each([
		['cut short', () => second.slice(0, -20), 'malformed'],
		['empty', () => new Uint8Array(), 'malformed'],
		['an older download', () => first, 'older-file']
	])('refuses a file that is %s', async (_name, file, code) => {
		await expect(confirmSavedFile('acc', await stored(second), file())).rejects.toMatchObject({ code });
		expect(api.markRecoveryKitChecked).not.toHaveBeenCalled();
	});

	it('refuses a file of another kit', async () => {
		const latest = { ...(await stored(second)), kitId: '00000000-0000-4000-8000-000000000001' };
		await expect(confirmSavedFile('acc', latest, second)).rejects.toMatchObject({ code: 'other-file' });
		expect(api.markRecoveryKitChecked).not.toHaveBeenCalled();
	});
});

describe('the state shown in settings', () => {
	it('never reports a generated kit as checked', async () => {
		const unchecked = await stored(first);
		const checked = await stored(first, '2026-10-03T00:00:00Z');
		expect(kitState(status({}), false)).toBe('none');
		expect(kitState(status({}), true)).toBe('phrase');
		expect(kitState(status({ latest: checked, checked, online: false }), true)).toBe('offline');
		expect(kitState(status({ latest: unchecked }), true)).toBe('unchecked');
		expect(kitState(status({ latest: unchecked, checked: { ...checked, kitId: 'another' } }), true)).toBe('unchecked');
		expect(kitState(status({ latest: checked, checked }), true)).toBe('checked');
		expect(kitState(status({ latest: await stored(second), checked }), true)).toBe('refresh');
		expect(kitState(status({ latest: checked, checked, refreshDue: true }), true)).toBe('refresh');
		expect(kitState(status({ latest: checked, checked, replaceDue: true }), true)).toBe('replace');
	});
});

describe('storing a new kit', () => {
	const summary = (kitId: string) => ({ kitId, snapshotRevision: 1, sha256: new Uint8Array() }) as RecoveryKitSummary;
	const kit = { pkg: first, words: ['one', 'two'], summary: summary('early') };
	const refusal = (code: string) => new ApiCallError(409, { error: { code, message: '' } } as never);

	beforeEach(() => vi.stubGlobal('location', { origin: 'https://auth.thelemail.test' }));

	it('is built again around the same words when the keys moved on', async () => {
		api.getRecoveryKitSources.mockResolvedValue(sources);
		api.putRecoveryKitPackage.mockRejectedValueOnce(refusal('crypto_state_stale')).mockResolvedValue({ kitId: 'late' });
		keystore.createRecoveryKit.mockResolvedValue({ ok: true, pkg: second, phrase: 'one two', summary: summary('late') });
		expect(await storeKit('acc', kit)).toEqual({ kitId: 'late' });
		expect(keystore.createRecoveryKit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ phrase: 'one two' }));
		expect(api.putRecoveryKitPackage).toHaveBeenLastCalledWith('acc', 'late', 1, second);
	});

	it('is not built again for any other refusal', async () => {
		api.putRecoveryKitPackage.mockRejectedValueOnce(refusal('conflict'));
		await expect(storeKit('acc', kit)).rejects.toBeInstanceOf(ApiCallError);
		expect(keystore.createRecoveryKit).not.toHaveBeenCalled();
	});
});

describe('refreshing', () => {
	it('stores the next package once for concurrent callers', async () => {
		const latest = await stored(first);
		api.getRecoveryKit.mockResolvedValue(status({ latest, refreshDue: true }));
		api.getRecoveryKitPackage.mockResolvedValue(first);
		api.getRecoveryKitSources.mockResolvedValue(sources);
		keystore.refreshRecoveryKit.mockResolvedValue({ ok: true, pkg: second, summary: { kitId: latest.kitId, snapshotRevision: 2 } });
		expect(await Promise.all([refreshKitIfDue('acc'), refreshKitIfDue('acc')])).toEqual([true, true]);
		expect(keystore.refreshRecoveryKit).toHaveBeenCalledExactlyOnceWith({ accountId: 'acc', previous: first, sources });
		expect(api.putRecoveryKitPackage).toHaveBeenCalledExactlyOnceWith('acc', latest.kitId, 2, second);
	});

	it('leaves a current kit, a missing kit and a kit of another master key alone', async () => {
		const latest = await stored(first);
		for (const s of [status({}), status({ latest }), status({ latest, refreshDue: true, replaceDue: true })]) {
			api.getRecoveryKit.mockResolvedValue(s);
			expect(await refreshKitIfDue('acc')).toBe(false);
		}
		expect(api.putRecoveryKitPackage).not.toHaveBeenCalled();
	});

	it('builds the first package of a kit whose words already work', async () => {
		api.getRecoveryKit.mockResolvedValue(status({ prepared: { kitId: 'next', wrapper: btoa('wrapper'), createdAt: '' } }));
		api.getRecoveryKitSources.mockResolvedValue(sources);
		keystore.assembleRecoveryKit.mockResolvedValue({ ok: true, pkg: first, summary: { kitId: 'next', snapshotRevision: 1 } });
		expect(await refreshKitIfDue('acc')).toBe(true);
		expect(keystore.assembleRecoveryKit).toHaveBeenCalledWith({ accountId: 'acc', wrapper: utf8('wrapper'), sources });
		expect(api.putRecoveryKitPackage).toHaveBeenCalledExactlyOnceWith('acc', 'next', 1, first);

		keystore.assembleRecoveryKit.mockResolvedValue({ ok: true, pkg: first, summary: { kitId: 'another', snapshotRevision: 1 } });
		await expect(refreshKitIfDue('acc')).rejects.toMatchObject({ code: 'other-file' });
		expect(api.putRecoveryKitPackage).toHaveBeenCalledOnce();
	});
});

describe('checking the current words', () => {
	it('tells wrong words from a kit that could not be read', async () => {
		const latest = await stored(second);
		api.getRecoveryKit.mockResolvedValue(status({ latest }));
		api.getRecoveryKitPackage.mockResolvedValue(second);
		for (const res of [{ ok: true }, { ok: false, code: 'phrase' }, { ok: false, code: 'decrypt' }, { ok: false, code: 'signature' }]) keystore.openRecoveryKit.mockResolvedValueOnce(res);
		expect(await checkWords('acc', ['one', 'two'])).toBe(true);
		expect(keystore.openRecoveryKit).toHaveBeenCalledWith({ pkg: second, phrase: 'one two' });
		expect(await checkWords('acc', ['one', 'two'])).toBe(false);
		expect(await checkWords('acc', ['one', 'two'])).toBe(false);
		await expect(checkWords('acc', ['one', 'two'])).rejects.toMatchObject({ code: 'signature' });
	});
});
