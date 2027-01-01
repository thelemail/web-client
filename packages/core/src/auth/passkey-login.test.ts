// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './memory-storage.fixture';
import { ApiCallError } from '$core/api/types';
import { encodePasskeyDescriptor } from '$core/keystore/credential/passkey';
import { base64UrlToBytes } from '$core/keystore/opaque-params';
import { b64encode } from '$core/keystore/productkeys/encoding';

vi.stubGlobal('localStorage', memoryStorage());
vi.stubGlobal('window', { location: { hostname: 'auth.thelemail.test' } });

const ACCOUNT = '120792e5-d313-4c0e-aa94-4a4b00cab094';
const CREDENTIAL = 'AwMDAw';
const prfInput = new Uint8Array(32).fill(5);

const api = vi.hoisted(() => ({ init: vi.fn(), complete: vi.fn() }));
const device = vi.hoisted(() => ({ assert: vi.fn(), evaluate: vi.fn() }));
const store = vi.hoisted(() => ({ unlock: vi.fn(), discard: vi.fn(), finish: vi.fn(), add: vi.fn(), forgetKey: vi.fn() }));

vi.mock('$core/api/passkeys', () => ({ passkeyLoginInit: api.init, passkeyLoginComplete: api.complete }));
vi.mock('$core/api/auth', () => ({ getMe: async () => ({ email: 'calloway@thelemail.test' }) }));
vi.mock('$core/dpop/client', () => ({ pendingDpopSlot: () => 'pending', adoptDpopKey: async () => undefined, forgetDpopKey: store.forgetKey }));
vi.mock('$core/keystore/keystore-client', () => ({ keystore: { passkeyUnlock: store.unlock } }));
vi.mock('$core/stores/session.svelte', () => ({ auth: { addSession: store.add } }));
vi.mock('./passkey-enrolment', () => ({
	expectOwnRp: (rpId: string) => {
		if (rpId !== window.location.hostname) throw new Error('another relying party');
	}
}));
vi.mock('./perform-login', () => ({ discardSession: store.discard, finishSignedIn: store.finish }));
vi.mock('./webauthn', async (original) => ({
	...(await original<typeof import('./webauthn')>()),
	getPrfAssertion: device.assert,
	evaluatePrf: device.evaluate
}));

const { abandonPasskeyLogin, confirmPasskeyLogin, signInWithPasskey } = await import('./passkey-login');
const { PasskeyUnlockError } = await import('./passkey-unlock-error');
const { knownPasskeys } = await import('./known-passkeys');

const descriptor = (change: object = {}) =>
	b64encode(
		encodePasskeyDescriptor({
			accountId: ACCOUNT,
			credentialId: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
			slotId: '5b1d7c1e-8f3a-4c62-9e0b-7a4d2f6c8b15',
			rpId: window.location.hostname,
			webauthnCredentialId: base64UrlToBytes(CREDENTIAL),
			publicKeyHash: new Uint8Array(32).fill(4),
			prfInput,
			...change
		})
	);

const output = (n = 7) => new Uint8Array(32).fill(n);
const grant = (change: object = {}) => ({
	accountId: ACCOUNT,
	accessToken: 'token',
	tokenType: 'DPoP',
	expiresInSeconds: 600,
	encryptedPrivateKey: 'key',
	masterKeyId: 'id',
	descriptor: descriptor(),
	wrapper: 'wrapper',
	...change
});

beforeEach(() => {
	localStorage.clear();
	for (const fn of [...Object.values(api), ...Object.values(device), ...Object.values(store)]) fn.mockReset();
	api.init.mockResolvedValue({ challengeId: 'ch', publicKey: {} });
	api.complete.mockResolvedValue(grant());
	device.assert.mockResolvedValue({ credential: { id: CREDENTIAL }, prfOutput: null });
	device.evaluate.mockImplementation(async () => output());
	store.unlock.mockResolvedValue({ ok: true });
	store.finish.mockResolvedValue({ status: 'complete', result: { slot: 2 } });
});

describe('signing in with a passkey', () => {
	it('asks twice on a new browser and once after that', async () => {
		expect(await signInWithPasskey({ rememberMe: false })).toEqual({ status: 'complete', slot: 2 });
		expect(device.assert).toHaveBeenLastCalledWith({}, []);
		expect(device.evaluate).toHaveBeenCalledOnce();

		device.assert.mockResolvedValue({ credential: { id: CREDENTIAL }, prfOutput: output() });
		expect(await signInWithPasskey({ rememberMe: false })).toEqual({ status: 'complete', slot: 2 });
		expect(device.assert).toHaveBeenLastCalledWith({}, [{ credentialId: CREDENTIAL, prfInput }]);
		expect(device.evaluate).toHaveBeenCalledOnce();
	});

	it('sends the assertion and never the PRF output', async () => {
		knownPasskeys.remember(ACCOUNT, { credentialId: CREDENTIAL, prfInput });
		device.assert.mockResolvedValue({ credential: { id: CREDENTIAL }, prfOutput: output() });
		await signInWithPasskey({ rememberMe: true });
		expect(api.complete).toHaveBeenCalledWith({ challengeId: 'ch', credential: { id: CREDENTIAL }, enrollPersistentSession: true }, 'pending');
	});

	it('asks again when the server holds another PRF input', async () => {
		knownPasskeys.remember(ACCOUNT, { credentialId: CREDENTIAL, prfInput: output(9) });
		const stale = output();
		device.assert.mockResolvedValue({ credential: { id: CREDENTIAL }, prfOutput: stale });
		await signInWithPasskey({ rememberMe: false });
		expect(stale.every((b) => b === 0)).toBe(true);
		expect(device.evaluate).toHaveBeenCalledWith(window.location.hostname, { credentialId: CREDENTIAL, prfInput });
	});

	it('waits for a click when the browser refuses the second prompt', async () => {
		device.evaluate.mockRejectedValueOnce(new DOMException('no gesture', 'NotAllowedError'));
		const first = await signInWithPasskey({ rememberMe: false });
		if (first.status !== 'confirmRequired') throw new Error(first.status);
		expect(store.discard).not.toHaveBeenCalled();

		device.evaluate.mockRejectedValueOnce(new DOMException('cancelled', 'NotAllowedError'));
		await expect(confirmPasskeyLogin(first.pending)).rejects.toThrow();
		expect(store.discard).not.toHaveBeenCalled();
		expect(await confirmPasskeyLogin(first.pending)).toEqual({ status: 'complete', slot: 2 });

		await abandonPasskeyLogin(first.pending);
		expect(store.discard).toHaveBeenCalledWith(ACCOUNT);
	});

	it.each([
		['the passkey has no PRF', () => device.evaluate.mockResolvedValue(null)],
		['the vault does not open', () => store.unlock.mockResolvedValue({ ok: false, code: 'unwrap_failed' })],
		['the server describes another account', () => api.complete.mockResolvedValue(grant({ descriptor: descriptor({ accountId: '5b1d7c1e-8f3a-4c62-9e0b-7a4d2f6c8b15' }) }))],
		['the server describes another credential', () => api.complete.mockResolvedValue(grant({ descriptor: descriptor({ webauthnCredentialId: new Uint8Array(4) }) }))],
		['the server names another relying party', () => api.complete.mockResolvedValue(grant({ descriptor: descriptor({ rpId: 'evil.test' }) }))]
	])('ends the new session when %s', async (_, arrange) => {
		arrange();
		await expect(signInWithPasskey({ rememberMe: false })).rejects.toThrow();
		expect(store.discard).toHaveBeenCalledWith(ACCOUNT);
		expect(store.finish).not.toHaveBeenCalled();
		expect(knownPasskeys.evaluations()).toEqual([]);
	});

	it('reports a vault that stays closed as an unlock failure', async () => {
		store.unlock.mockResolvedValue({ ok: false, code: 'unwrap_failed' });
		await expect(signInWithPasskey({ rememberMe: false })).rejects.toBeInstanceOf(PasskeyUnlockError);
	});

	it('opens no session and forgets the passkey when the server refuses it', async () => {
		knownPasskeys.remember(ACCOUNT, { credentialId: CREDENTIAL, prfInput });
		const unused = output();
		device.assert.mockResolvedValue({ credential: { id: CREDENTIAL }, prfOutput: unused });
		api.complete.mockRejectedValue(new ApiCallError(401, undefined));
		await expect(signInWithPasskey({ rememberMe: false })).rejects.toBeInstanceOf(ApiCallError);
		expect(unused.every((b) => b === 0)).toBe(true);
		expect(store.forgetKey).toHaveBeenCalledWith('pending');
		expect(store.add).not.toHaveBeenCalled();
		expect(knownPasskeys.evaluations()).toEqual([]);
	});

	it('creates nothing when the prompt is cancelled', async () => {
		device.assert.mockRejectedValue(new DOMException('cancelled', 'NotAllowedError'));
		await expect(signInWithPasskey({ rememberMe: false })).rejects.toThrow();
		expect(api.complete).not.toHaveBeenCalled();
		expect(store.add).not.toHaveBeenCalled();
	});
});
