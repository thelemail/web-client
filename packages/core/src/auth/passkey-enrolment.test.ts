// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './memory-storage.fixture';

vi.stubGlobal('localStorage', memoryStorage());
vi.stubGlobal('window', { location: { hostname: 'auth.thelemail.test' } });

const ACCOUNT = '120792e5-d313-4c0e-aa94-4a4b00cab094';
const MIGRATION = '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4';
const PASSKEY = '5b1d7c1e-8f3a-4c62-9e0b-7a4d2f6c8b15';

const api = vi.hoisted(() => ({
	startPasskeyEnrolment: vi.fn(),
	startPasskeyRemoval: vi.fn(),
	registerMigrationPasskey: vi.fn(),
	stagePasskey: vi.fn(),
	passkeyTargetInit: vi.fn(),
	passkeyTargetComplete: vi.fn(),
	getStagedPasskey: vi.fn(),
	proveCredential: vi.fn()
}));
const device = vi.hoisted(() => ({ create: vi.fn(), evaluate: vi.fn(), assert: vi.fn(), forget: vi.fn() }));
const worker = vi.hoisted(() => ({ passkeyStage: vi.fn(), passkeyVerify: vi.fn(), passkeyRemove: vi.fn() }));
const flow = vi.hoisted(() => ({ activate: vi.fn(), abandon: vi.fn(), head: vi.fn() }));

vi.mock('$core/api/credentialMigrations', () => api);
vi.mock('$core/auth/product-keys', () => ({ loadCommittedBundles: async () => [] }));
vi.mock('$core/keystore/keystore-client', () => ({ keystore: worker }));
vi.mock('./credential-migration', () => {
	class CredentialMigrationError extends Error {
		constructor(
			readonly reason: string,
			detail: string
		) {
			super(detail);
		}
	}
	return {
		CredentialMigrationError,
		activate: flow.activate,
		abandonMigration: flow.abandon,
		headState: flow.head,
		settleHead: async () => undefined,
		recordMigration: () => undefined,
		resend: (call: () => unknown) => call(),
		guarded: async (ticket: unknown, work: () => Promise<unknown>) => {
			try {
				return await work();
			} catch (err) {
				await flow.abandon(ticket);
				throw err;
			}
		},
		required: (res: { ok: boolean; code?: string }) => {
			if (!res.ok) throw new CredentialMigrationError('refused', res.code ?? '');
			return res;
		}
	};
});
vi.mock('./webauthn-prf', () => ({
	createPrfCredential: device.create,
	evaluatePrf: device.evaluate,
	getPrfAssertion: device.assert,
	forgetUnknownCredential: device.forget
}));

const { PasskeyCannotUnlockError, PasskeyEnrolment, removePasskey } = await import('./passkey-enrolment');
const { knownPasskeys } = await import('./known-passkeys');

const output = () => new Uint8Array(32).fill(7);
const cancelled = () => new DOMException('cancelled', 'NotAllowedError');
const started = (kind: string) => ({ migration: { migrationId: MIGRATION, kind }, migrationGrant: 'grant' });

function enrolment() {
	const e = new PasskeyEnrolment(ACCOUNT);
	e.name = 'Mac';
	return e;
}

beforeEach(() => {
	localStorage.clear();
	for (const fn of [api, device, worker, flow].flatMap((group) => Object.values(group))) fn.mockReset();
	api.startPasskeyEnrolment.mockResolvedValue({ started: started('passkey_enroll'), slotId: PASSKEY, rpId: window.location.hostname, prfInput: btoa('p'.repeat(32)), publicKey: {} });
	api.registerMigrationPasskey.mockResolvedValue({ webauthnCredentialId: 'AwMDAw==', publicKeyHash: 'hash' });
	api.passkeyTargetInit.mockResolvedValue({ publicKey: {} });
	api.passkeyTargetComplete.mockResolvedValue({ grant: 'target', challenge: 'challenge' });
	api.getStagedPasskey.mockResolvedValue({ descriptor: 'descriptor', staged: { head: 'head' } });
	device.create.mockImplementation(async () => ({ credential: { id: 'AwMDAw' }, prfOutput: output(), prfRefused: false }));
	device.evaluate.mockImplementation(async () => output());
	device.assert.mockImplementation(async () => ({ credential: { id: 'AwMDAw' }, prfOutput: output() }));
	flow.head.mockResolvedValue({});
	worker.passkeyStage.mockResolvedValue({ ok: true, staged: { head: 'head' } });
	worker.passkeyVerify.mockResolvedValue({ ok: true, proof: 'proof', signature: 'signature' });
	worker.passkeyRemove.mockResolvedValue({ ok: true, staged: { head: 'head' } });
});

describe('adding a passkey', () => {
	it('creates, confirms and activates, with one prompt per step', async () => {
		const e = enrolment();
		expect(await e.advance()).toBe('confirm');
		expect(flow.activate).not.toHaveBeenCalled();
		expect(await e.advance()).toBe('done');
		expect(device.evaluate).not.toHaveBeenCalled();
		expect(api.proveCredential).toHaveBeenCalledWith(MIGRATION, 'target', 'proof', 'signature');
		expect(flow.activate).toHaveBeenCalledOnce();
		expect(knownPasskeys.evaluations(ACCOUNT)).toHaveLength(1);
		await e.abandon();
		expect(flow.abandon).not.toHaveBeenCalled();
	});

	it('asks once more when creation returns no PRF output', async () => {
		device.create.mockResolvedValue({ credential: { id: 'AwMDAw' }, prfOutput: null, prfRefused: false });
		const e = enrolment();
		expect(await e.advance()).toBe('evaluate');
		expect(worker.passkeyStage).not.toHaveBeenCalled();
		expect(await e.advance()).toBe('confirm');
		expect(await e.advance()).toBe('done');
	});

	it.each([
		['creation says PRF is off', () => device.create.mockResolvedValue({ credential: { id: 'AwMDAw' }, prfOutput: null, prfRefused: true }), 1],
		[
			'the extra prompt returns nothing',
			() => {
				device.create.mockResolvedValue({ credential: { id: 'AwMDAw' }, prfOutput: null, prfRefused: false });
				device.evaluate.mockResolvedValue(null);
			},
			2
		],
		['the confirmation returns nothing', () => device.assert.mockResolvedValue({ credential: { id: 'AwMDAw' }, prfOutput: null }), 2]
	])('adds nothing when %s', async (_, arrange, steps) => {
		arrange();
		const e = enrolment();
		for (let i = 1; i < steps; i++) await e.advance();
		await expect(e.advance()).rejects.toBeInstanceOf(PasskeyCannotUnlockError);
		expect(flow.activate).not.toHaveBeenCalled();
		expect(flow.abandon).toHaveBeenCalledOnce();
		expect(device.forget).toHaveBeenCalledWith(window.location.hostname, 'AwMDAw');
		expect(knownPasskeys.evaluations()).toEqual([]);
	});

	it('keeps the step open after a cancelled prompt and abandons it on leaving', async () => {
		device.create.mockRejectedValueOnce(cancelled());
		const e = enrolment();
		await expect(e.advance()).rejects.toThrow();
		expect(e.next).toBe('create');
		expect(await e.advance()).toBe('confirm');
		expect(api.startPasskeyEnrolment).toHaveBeenCalledOnce();
		device.assert.mockRejectedValueOnce(cancelled());
		await expect(e.advance()).rejects.toThrow();
		expect(e.next).toBe('confirm');
		await e.abandon();
		expect(flow.abandon).toHaveBeenCalledOnce();
		expect(device.forget).toHaveBeenCalledOnce();
	});

	it('refuses a relying party that is not this origin before any prompt', async () => {
		api.startPasskeyEnrolment.mockResolvedValue({ started: started('passkey_enroll'), slotId: PASSKEY, rpId: 'thelemail.test', prfInput: '', publicKey: {} });
		await expect(enrolment().advance()).rejects.toThrow('relying party');
		expect(device.create).not.toHaveBeenCalled();
		expect(flow.abandon).toHaveBeenCalledOnce();
	});

	it('wipes the PRF output when the key state cannot be read', async () => {
		const held = output();
		device.create.mockResolvedValue({ credential: { id: 'AwMDAw' }, prfOutput: held, prfRefused: false });
		flow.head.mockRejectedValue(new Error('offline'));
		await expect(enrolment().advance()).rejects.toThrow('offline');
		expect(held.every((b) => b === 0)).toBe(true);
	});
});

describe('turning a paused passkey on again', () => {
	const resumed = { webauthnCredentialId: 'AwMDAw==', publicKeyHash: 'hash' };
	const resume = () => new PasskeyEnrolment(ACCOUNT, PASSKEY);

	it('uses the credential it has and never creates or forgets one', async () => {
		const opened = await api.startPasskeyEnrolment();
		api.startPasskeyEnrolment.mockResolvedValue({ ...opened, resumed });
		const e = resume();
		expect(await e.advance()).toBe('confirm');
		expect(api.startPasskeyEnrolment).toHaveBeenLastCalledWith(ACCOUNT, expect.any(String), PASSKEY);
		expect(device.evaluate).toHaveBeenCalledWith(window.location.hostname, expect.objectContaining({ credentialId: 'AwMDAw' }));
		expect(worker.passkeyStage).toHaveBeenCalledWith(expect.objectContaining({ passkey: expect.objectContaining(resumed) }));
		expect(await e.advance()).toBe('done');
		expect(device.create).not.toHaveBeenCalled();
		expect(api.registerMigrationPasskey).not.toHaveBeenCalled();

		device.evaluate.mockResolvedValue(null);
		await expect(resume().advance()).rejects.toBeInstanceOf(PasskeyCannotUnlockError);
		expect(device.forget).not.toHaveBeenCalled();
	});

	it('stops when the server opens an enrolment of a new passkey', async () => {
		await expect(resume().advance()).rejects.toThrow('another enrolment');
		expect(device.evaluate).not.toHaveBeenCalled();
		expect(flow.abandon).toHaveBeenCalledOnce();
	});
});

describe('removing a passkey', () => {
	const removal = (passkeyId: string) => ({ ...started('passkey_remove'), removedPasskeys: [{ passkeyId, credentialHash: 'c', wrapperHash: 'w' }] });

	it('stages a head without it and activates', async () => {
		api.startPasskeyRemoval.mockResolvedValue(removal(PASSKEY));
		await removePasskey(ACCOUNT, PASSKEY);
		expect(worker.passkeyRemove).toHaveBeenCalledWith(expect.objectContaining({ removed: expect.objectContaining({ passkeyId: PASSKEY }) }));
		expect(flow.activate).toHaveBeenCalledOnce();
	});

	it('stops when the server names another passkey', async () => {
		api.startPasskeyRemoval.mockResolvedValue(removal(MIGRATION));
		await expect(removePasskey(ACCOUNT, PASSKEY)).rejects.toThrow('another passkey');
		expect(flow.activate).not.toHaveBeenCalled();
		expect(flow.abandon).toHaveBeenCalledOnce();
	});
});
