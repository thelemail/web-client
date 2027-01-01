import {
	browserSupportsWebAuthn,
	platformAuthenticatorIsAvailable,
	startAuthentication,
	startRegistration,
	WebAuthnError
} from '@simplewebauthn/browser';
import type {
	AuthenticationResponseJSON,
	PublicKeyCredentialCreationOptionsJSON,
	PublicKeyCredentialHint,
	PublicKeyCredentialRequestOptionsJSON,
	RegistrationResponseJSON
} from '@simplewebauthn/browser';
import { bytesToBase64Url } from '$core/keystore/opaque-params';
import { m } from '$paraglide/messages.js';

export function webauthnSupported(): boolean {
	return browserSupportsWebAuthn();
}

export async function platformAuthenticatorAvailable(): Promise<boolean> {
	if (!browserSupportsWebAuthn()) return false;
	try {
		return await platformAuthenticatorIsAvailable();
	} catch {
		return false;
	}
}

function unwrap<T>(options: unknown): T {
	const o = options as { publicKey?: T };
	return (o?.publicKey ?? options) as T;
}

export type AssertionCredential = Pick<AuthenticationResponseJSON, 'id' | 'rawId' | 'type' | 'authenticatorAttachment' | 'response'>;
export type AttestationCredential = Pick<RegistrationResponseJSON, 'id' | 'rawId' | 'type' | 'authenticatorAttachment' | 'response'>;

interface PublicCredential {
	id: string;
	rawId: string;
	type: 'public-key';
	authenticatorAttachment?: AuthenticationResponseJSON['authenticatorAttachment'];
}

function envelope({ id, rawId, type, authenticatorAttachment }: PublicCredential): PublicCredential {
	return { id, rawId, type, ...(authenticatorAttachment ? { authenticatorAttachment } : {}) };
}

function assertionOf(res: AuthenticationResponseJSON): AssertionCredential {
	const { clientDataJSON, authenticatorData, signature, userHandle } = res.response;
	return { ...envelope(res), response: { clientDataJSON, authenticatorData, signature, ...(userHandle ? { userHandle } : {}) } };
}

function attestationOf(res: RegistrationResponseJSON): AttestationCredential {
	const { clientDataJSON, attestationObject, transports } = res.response;
	return { ...envelope(res), response: { clientDataJSON, attestationObject, ...(transports ? { transports } : {}) } };
}

const PRF_BYTES = 32;

function prfExtension(prf: AuthenticationExtensionsPRFInputs): object {
	return { prf };
}

function prfResults(results: object): AuthenticationExtensionsPRFOutputs | undefined {
	return (results as AuthenticationExtensionsClientOutputs).prf;
}

function takePrfOutput(results: object): Uint8Array<ArrayBuffer> | null {
	const first = prfResults(results)?.results?.first;
	if (!first) return null;
	const view = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
	const output = view.length === PRF_BYTES ? new Uint8Array(view) : null;
	view.fill(0);
	return output;
}

export interface PrfEvaluation {
	credentialId: string;
	prfInput: Uint8Array;
}

export interface PrfAssertion {
	credential: AssertionCredential;
	prfOutput: Uint8Array<ArrayBuffer> | null;
}

export interface PrfAttestation {
	credential: AttestationCredential;
	prfRefused: boolean;
	prfOutput: Uint8Array<ArrayBuffer> | null;
}

export async function getAssertion(options: unknown): Promise<AssertionCredential> {
	return assertionOf(await startAuthentication({ optionsJSON: unwrap<PublicKeyCredentialRequestOptionsJSON>(options) }));
}

export async function getPrfAssertion(options: unknown, evaluations: PrfEvaluation[]): Promise<PrfAssertion> {
	const optionsJSON = unwrap<PublicKeyCredentialRequestOptionsJSON>(options);
	const evalByCredential = Object.fromEntries(evaluations.map((e) => [e.credentialId, { first: e.prfInput as BufferSource }]));
	const res = await startAuthentication({
		optionsJSON:
			evaluations.length > 0
				? {
						...optionsJSON,
						allowCredentials: evaluations.map((e) => ({ id: e.credentialId, type: 'public-key' })),
						extensions: { ...optionsJSON.extensions, ...prfExtension({ evalByCredential }) }
					}
				: optionsJSON
	});
	return { credential: assertionOf(res), prfOutput: takePrfOutput(res.clientExtensionResults) };
}

export async function evaluatePrf(rpId: string, evaluation: PrfEvaluation): Promise<Uint8Array<ArrayBuffer> | null> {
	const challenge = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
	const { prfOutput } = await getPrfAssertion({ challenge, rpId, userVerification: 'required' }, [evaluation]);
	return prfOutput;
}

export async function createPrfCredential(options: unknown, prfInput: Uint8Array): Promise<PrfAttestation> {
	const optionsJSON = unwrap<PublicKeyCredentialCreationOptionsJSON>(options);
	const res = await startRegistration({
		optionsJSON: { ...optionsJSON, extensions: { ...optionsJSON.extensions, ...prfExtension({ eval: { first: prfInput as BufferSource } }) } }
	});
	return { credential: attestationOf(res), prfOutput: takePrfOutput(res.clientExtensionResults), prfRefused: prfResults(res.clientExtensionResults)?.enabled === false };
}

export function forgetUnknownCredential(rpId: string, credentialId: string): void {
	const api = PublicKeyCredential as typeof PublicKeyCredential & { signalUnknownCredential?: (o: { rpId: string; credentialId: string }) => Promise<void> };
	api.signalUnknownCredential?.({ rpId, credentialId }).catch((err: unknown) => console.warn('webauthn: the unused passkey was not reported', err));
}

export async function createCredential(
	options: unknown,
	hints?: PublicKeyCredentialHint[]
): Promise<AttestationCredential> {
	const optionsJSON = unwrap<PublicKeyCredentialCreationOptionsJSON>(options);
	return attestationOf(await startRegistration({ optionsJSON: hints ? { ...optionsJSON, hints } : optionsJSON }));
}

export type WebauthnFailure =
	| 'aborted'
	| 'notAllowed'
	| 'duplicate'
	| 'noVerification'
	| 'unsupported'
	| 'security'
	| 'unknown';

const NAMED: Record<string, WebauthnFailure> = {
	AbortError: 'aborted',
	NotAllowedError: 'notAllowed',
	InvalidStateError: 'duplicate',
	ConstraintError: 'noVerification',
	NotSupportedError: 'unsupported',
	SecurityError: 'security'
};

const CODED: Record<string, WebauthnFailure> = {
	ERROR_CEREMONY_ABORTED: 'aborted',
	ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'duplicate',
	ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT: 'noVerification',
	ERROR_AUTO_REGISTER_USER_VERIFICATION_FAILURE: 'noVerification',
	ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT: 'unsupported',
	ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG: 'unsupported',
	ERROR_INVALID_DOMAIN: 'security',
	ERROR_INVALID_RP_ID: 'security'
};

export function webauthnFailure(err: unknown): WebauthnFailure | null {
	if (err instanceof WebAuthnError) {
		const cause = err.cause instanceof Error ? err.cause.name : '';
		return CODED[err.code] ?? NAMED[err.name] ?? NAMED[cause] ?? 'unknown';
	}
	if (err instanceof DOMException) return NAMED[err.name] ?? 'unknown';
	return null;
}

export function webauthnFailureMessage(failure: WebauthnFailure): string {
	switch (failure) {
		case 'notAllowed':
			return m.auth_webauthn_err_not_allowed();
		case 'duplicate':
			return m.auth_webauthn_err_duplicate();
		case 'noVerification':
			return m.auth_webauthn_err_no_verification();
		case 'unsupported':
			return m.auth_webauthn_err_unsupported();
		case 'security':
			return m.auth_webauthn_err_security();
		default:
			return m.auth_webauthn_err_unknown();
	}
}
