import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '$core/api/types';
import { createCredential, getAssertion, webauthnFailure, webauthnFailureMessage } from './webauthn';
import { createPrfCredential, evaluatePrf, getPrfAssertion } from './webauthn-prf';
import { m } from '$paraglide/messages.js';

const creationOptions = {
	publicKey: {
		rp: { id: 'localhost', name: 'Thelemail' },
		user: { id: 'dXNlcg', name: 'ada@thelemail.com', displayName: 'Ada' },
		challenge: 'Y2hhbGxlbmdl',
		pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
		authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
		excludeCredentials: [{ id: 'a2V5', type: 'public-key' }]
	}
};

const requestOptions = {
	publicKey: {
		challenge: 'Y2hhbGxlbmdl',
		rpId: 'localhost',
		userVerification: 'required',
		allowCredentials: [{ id: 'a2V5', type: 'public-key' }]
	}
};

const credentials = { create: vi.fn(), get: vi.fn() };

function rejectWith(name: string) {
	const error = new DOMException('browser said no', name);
	credentials.create.mockRejectedValue(error);
	credentials.get.mockRejectedValue(error);
}

async function registrationFailure(name: string) {
	rejectWith(name);
	return webauthnFailure(await createCredential(creationOptions).catch((err: unknown) => err));
}

async function authenticationFailure(name: string) {
	rejectWith(name);
	return webauthnFailure(await getAssertion(requestOptions).catch((err: unknown) => err));
}

describe('webauthnFailure', () => {
	beforeEach(() => {
		vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
		Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		credentials.create.mockReset();
		credentials.get.mockReset();
	});

	it('reads a cancelled or timed out registration through the library wrapper', async () => {
		expect(await registrationFailure('NotAllowedError')).toBe('notAllowed');
	});

	it('reads a cancelled or timed out assertion through the library wrapper', async () => {
		expect(await authenticationFailure('NotAllowedError')).toBe('notAllowed');
	});

	it('reads aborted ceremonies from either direction', async () => {
		expect(await registrationFailure('AbortError')).toBe('aborted');
		expect(await authenticationFailure('AbortError')).toBe('aborted');
	});

	it('reads a key that is already registered', async () => {
		expect(await registrationFailure('InvalidStateError')).toBe('duplicate');
	});

	it('reads a key that cannot verify the user', async () => {
		expect(await registrationFailure('ConstraintError')).toBe('noVerification');
	});

	it('reads unsupported algorithms and unknown authenticator errors', async () => {
		expect(await registrationFailure('NotSupportedError')).toBe('unsupported');
		expect(await registrationFailure('UnknownError')).toBe('unknown');
	});

	it('reads a raw DOMException', () => {
		expect(webauthnFailure(new DOMException('', 'NotAllowedError'))).toBe('notAllowed');
		expect(webauthnFailure(new DOMException('', 'InvalidStateError'))).toBe('duplicate');
	});

	it('leaves API and other errors to the caller', () => {
		expect(webauthnFailure(new ApiCallError(409, null, 'conflict'))).toBeNull();
		expect(webauthnFailure(new TypeError('Failed to fetch'))).toBeNull();
		expect(webauthnFailure(undefined)).toBeNull();
	});

	it('passes the hint to the browser', async () => {
		credentials.create.mockRejectedValue(new DOMException('', 'NotAllowedError'));
		await createCredential(creationOptions, ['security-key']).catch(() => {});
		expect(credentials.create.mock.calls[0][0].publicKey.hints).toEqual(['security-key']);
	});

	it('has a message for every failure the user can act on', () => {
		expect(webauthnFailureMessage('notAllowed')).toBe(m.auth_webauthn_err_not_allowed());
		expect(webauthnFailureMessage('duplicate')).toBe(m.auth_webauthn_err_duplicate());
		expect(webauthnFailureMessage('noVerification')).toBe(m.auth_webauthn_err_no_verification());
	});
});

describe('what leaves the browser after a WebAuthn prompt', () => {
	const secret = Array.from({ length: 32 }, (_, i) => 200 - i);
	const bytes = (...values: number[]) => new Uint8Array(values).buffer;
	const evaluation = { credentialId: 'a2V5', prfInput: new Uint8Array(32).fill(5) };
	let results: unknown;

	function answer(response: object) {
		return { id: 'a2V5', rawId: bytes(1), type: 'public-key', authenticatorAttachment: 'platform', response, getClientExtensionResults: () => results };
	}

	beforeEach(() => {
		vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
		Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true });
		results = { credProps: { rk: true }, prf: { enabled: true, results: { first: new Uint8Array(secret).buffer } } };
		credentials.get.mockImplementation(async () => answer({ clientDataJSON: bytes(1), authenticatorData: bytes(2), signature: bytes(3), userHandle: bytes(4) }));
		credentials.create.mockImplementation(async () => answer({ clientDataJSON: bytes(1), attestationObject: bytes(2), getTransports: () => ['internal'] }));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		credentials.create.mockReset();
		credentials.get.mockReset();
	});

	it('hands over the PRF output apart from the credential it sends', async () => {
		const signedIn = await getPrfAssertion(requestOptions, [evaluation]);
		const created = await createPrfCredential(creationOptions, evaluation.prfInput);
		expect([...signedIn.prfOutput!]).toEqual(secret);
		expect(created.credential.response.transports).toEqual(['internal']);
		for (const sent of [signedIn.credential, created.credential, await getAssertion(requestOptions), await createCredential(creationOptions)]) {
			expect(Object.keys(sent).sort()).toEqual(['authenticatorAttachment', 'id', 'rawId', 'response', 'type']);
			expect(JSON.stringify(sent)).not.toMatch(/prf|credProps|clientExtensionResults/);
		}
	});

	it('wipes the buffer the browser returned', async () => {
		const buffer = new Uint8Array(secret).buffer;
		results = { prf: { results: { first: buffer } } };
		await getPrfAssertion(requestOptions, [evaluation]);
		expect(new Uint8Array(buffer).every((b) => b === 0)).toBe(true);
	});

	it('asks each passkey for its own PRF input and requires user verification', async () => {
		await evaluatePrf('localhost', evaluation);
		const { publicKey } = credentials.get.mock.calls[0][0];
		expect(publicKey.userVerification).toBe('required');
		expect(publicKey.allowCredentials).toHaveLength(1);
		expect(publicKey.extensions.prf.evalByCredential).toEqual({ a2V5: { first: evaluation.prfInput } });
	});

	it.each([
		['missing', {}],
		['disabled', { prf: { enabled: false } }],
		['short', { prf: { results: { first: new Uint8Array(16).buffer } } }]
	])('reports no PRF output when it is %s', async (_, given) => {
		results = given;
		expect((await getPrfAssertion(requestOptions, [evaluation])).prfOutput).toBeNull();
		const created = await createPrfCredential(creationOptions, evaluation.prfInput);
		expect(created.prfOutput).toBeNull();
		expect(created.prfRefused).toBe('prf' in given && 'enabled' in given.prf);
	});
});
