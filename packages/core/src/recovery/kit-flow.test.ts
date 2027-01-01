import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError, type ErrorCode } from '$core/api/types';
import { m } from '$paraglide/messages.js';

const ACCOUNT = '5b0d1f8e-6a43-4c3e-9f1a-2c7d0e4b8a61';
const WORDS = `${'abandon '.repeat(23)}art`.split(' ');

const migration = vi.hoisted(() => ({ enrollRecovery: vi.fn(), resumeCredentialMigration: vi.fn() }));
vi.mock('$core/auth/credential-migration', () => ({
	...migration,
	CredentialMigrationError: class extends Error {
		constructor(
			readonly reason: string,
			detail: string,
			options?: ErrorOptions
		) {
			super(detail, options);
		}
	}
}));
const keys = vi.hoisted(() => ({ ensureConverted: vi.fn() }));
vi.mock('$core/auth/product-keys', () => keys);
const kits = vi.hoisted(() => ({ prepareKit: vi.fn(), storeKit: vi.fn(), latestKit: vi.fn() }));
vi.mock('./offline-kit', async (importOriginal) => ({ ...(await importOriginal<typeof import('./offline-kit')>()), ...kits }));
const auth = vi.hoisted(() => ({ markRecoveryEnabled: vi.fn(), loadProfile: vi.fn() }));
vi.mock('$core/stores/session.svelte', () => ({ auth }));

const { CredentialMigrationError } = await import('$core/auth/credential-migration');
const { KitFlow } = await import('./kit-flow.svelte');

const refusal = (status: number, code: string) => new ApiCallError(status, { error: { code: code as ErrorCode, message: code } }, code);
const offline = () => new TypeError('Failed to fetch');

beforeEach(() => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	for (const group of [migration, keys, kits, auth]) for (const fn of Object.values(group)) fn.mockReset();
	keys.ensureConverted.mockResolvedValue(true);
	migration.resumeCredentialMigration.mockResolvedValue(null);
	kits.prepareKit.mockResolvedValue({ pkg: new Uint8Array(), words: WORDS, summary: {} });
	kits.storeKit.mockResolvedValue({ kitId: 'kit' });
	kits.latestKit.mockResolvedValue({ stored: {}, pkg: new Uint8Array() });
});

async function answered() {
	const flow = new KitFlow(ACCOUNT);
	expect(await flow.prepare()).toBe(true);
	flow.quiz!.questions.forEach((q, i) => (flow.quiz!.answers[i] = q.word));
	return flow;
}

describe('KitFlow activation', () => {
	it.each([
		['the request never left', offline(), m.offline_kit_store_failed],
		['the connection dropped during activation', new CredentialMigrationError('unknown_outcome', 'lost', { cause: offline() }), m.offline_kit_store_failed],
		['the server failed during activation', new CredentialMigrationError('unknown_outcome', 'lost', { cause: refusal(503, 'unavailable') }), m.offline_kit_store_unconfirmed],
		['the keystore refused', new CredentialMigrationError('refused', 'wrapper'), m.offline_kit_store_unfinished],
		['the server refused', refusal(409, 'crypto_state_stale'), m.offline_kit_store_unfinished]
	])('explains that %s', async (_, err, message) => {
		const flow = await answered();
		migration.enrollRecovery.mockRejectedValueOnce(err);
		expect(await flow.activate()).toBe(false);
		expect(flow.error).toBe(message());
		expect(flow.failed).toBe(true);
		expect(auth.markRecoveryEnabled).not.toHaveBeenCalled();
	});

	it('clears the failure when a retry works', async () => {
		const flow = await answered();
		migration.enrollRecovery.mockRejectedValueOnce(offline());
		await flow.activate();
		expect(await flow.activate()).toBe(true);
		expect(flow.failed).toBe(false);
		expect(flow.error).toBe('');
		expect(auth.markRecoveryEnabled).toHaveBeenCalledWith(ACCOUNT);
	});

	it('does not count a cancelled confirmation as a failure', async () => {
		const flow = await answered();
		migration.enrollRecovery.mockRejectedValueOnce(refusal(403, 'reauthentication_required'));
		await flow.activate();
		expect(flow.error).toBe(m.recovery_start_confirm_needed());
		expect(flow.failed).toBe(false);
	});
});

it('counts a kit that could not be made as a failure', async () => {
	const flow = new KitFlow(ACCOUNT);
	kits.prepareKit.mockRejectedValueOnce(offline());
	expect(await flow.prepare()).toBe(false);
	expect(flow.failed).toBe(true);
});
