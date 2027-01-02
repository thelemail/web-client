import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { bytesToBase64Url } from '$core/keystore/opaque-params';
import { assertionOf, attestationOf, unwrap, type AssertionCredential, type AttestationCredential } from './webauthn';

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
