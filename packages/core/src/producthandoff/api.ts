import { ApiCallError, type ErrorEnvelope, type TokenType } from '$core/api/types';
import type { ProductKeysProduct, ProductKeysResponse } from '$core/api/productKeys';
import { dpopProof, nonceChallenge, observeResponse, schemeFor } from '$core/dpop/client';
import { version } from '$app/env';

export interface DescriptorResponse {
	requestId: string;
	descriptor: string;
	descriptorDigest: string;
	expiresAt: string;
}

export interface RedemptionResponse {
	accountId: string;
	sessionId: string;
	accessToken: string;
	tokenType?: TokenType;
	expiresIn: number;
	adoptBy: string;
	envelope: string;
	serverHalf: string | null;
}

export interface AcknowledgementResponse {
	accountId: string;
	sessionId: string;
	cookieInstalled: boolean;
	csrfToken?: string;
}

export interface AdoptionResponse {
	status: 'created' | 'authorized' | 'redeemed' | 'acknowledged' | 'expired' | 'cancelled';
	sessionId: string;
	active: boolean;
}

export interface HostToken {
	accessToken: string;
	tokenType?: TokenType;
}

interface HostCall {
	method?: 'GET' | 'POST';
	body?: unknown;
	csrf?: string;
	token?: HostToken;
	dpopSlot?: string;
}

export async function hostFetch<T>(path: string, call: HostCall = {}, nonced = false): Promise<T> {
	const url = window.location.origin + path;
	const method = call.method ?? 'GET';
	const headers: Record<string, string> = { 'X-Client-Version': version };
	if (call.body !== undefined) headers['Content-Type'] = 'application/json';
	if (call.csrf) headers['X-CSRF-Token'] = call.csrf;
	if (call.token) headers['Authorization'] = `${schemeFor(call.token.tokenType)} ${call.token.accessToken}`;
	const proof = call.dpopSlot ? await dpopProof(call.dpopSlot, method, url, call.token?.accessToken) : null;
	if (proof) headers['DPoP'] = proof;
	else if (call.token?.tokenType === 'DPoP') throw new TypeError('dpop: no proof for a bound token');
	const resp = await fetch(url, {
		method,
		credentials: 'same-origin',
		cache: 'no-store',
		referrerPolicy: 'no-referrer',
		headers,
		body: call.body === undefined ? undefined : JSON.stringify(call.body)
	});
	observeResponse(url, resp.headers);
	if (resp.status === 204) return undefined as T;
	const json = (resp.headers.get('content-type') ?? '').includes('application/json') ? await resp.json().catch(() => null) : null;
	if (!resp.ok) {
		const envelope = json as ErrorEnvelope | null;
		if (!nonced && headers['DPoP'] && nonceChallenge(resp.status, resp.headers, envelope?.error?.code)) {
			return hostFetch<T>(path, call, true);
		}
		throw new ApiCallError(resp.status, envelope, envelope?.error?.message ?? `HTTP ${resp.status}`);
	}
	return json as T;
}

export function bootstrap(): Promise<{ csrfToken: string; signInAtAuth?: boolean }> {
	return hostFetch('/v1/auth/handoffs/bootstrap');
}

export function createRequest(
	dpopSlot: string,
	body: {
		state: string;
		codeChallenge: string;
		codeChallengeMethod: 'S256';
		receiverPublicKey: string;
		expectedAccountId: string | null;
		existingSessionId: string | null;
		requireFreshAuth?: boolean;
	},
	csrf: string
): Promise<DescriptorResponse> {
	return hostFetch('/v1/auth/handoffs/requests', { method: 'POST', body, csrf, dpopSlot });
}

export function redeem(
	dpopSlot: string,
	body: { requestId: string; code: string; state: string; verifier: string; remember: boolean },
	csrf: string
): Promise<RedemptionResponse> {
	return hostFetch('/v1/auth/handoffs/redeem', { method: 'POST', body, csrf, dpopSlot });
}

export function acknowledge(
	requestId: string,
	dpopSlot: string,
	token: HostToken,
	body: { envelopeDigest: string; identityManifestHash: string }
): Promise<AcknowledgementResponse> {
	return hostFetch(`/v1/auth/handoffs/${requestId}/ack`, { method: 'POST', body, token, dpopSlot });
}

export function adoption(requestId: string, dpopSlot: string, token: HostToken): Promise<AdoptionResponse> {
	return hostFetch(`/v1/auth/handoffs/${requestId}/adoption`, { token, dpopSlot });
}

export function cancel(requestId: string, csrf: string): Promise<void> {
	return hostFetch(`/v1/auth/handoffs/${requestId}/cancel`, { method: 'POST', csrf });
}

export function productKeys(product: ProductKeysProduct, dpopSlot: string, token: HostToken): Promise<ProductKeysResponse> {
	return hostFetch(`/v1/me/product-keys/${product}`, { token, dpopSlot });
}

export function productBundle(
	product: ProductKeysProduct,
	bundleId: string,
	revision: number,
	dpopSlot: string,
	token: HostToken
): Promise<{ bundle: string }> {
	return hostFetch(`/v1/me/product-keys/${product}/bundles/${bundleId}/revisions/${revision}`, { token, dpopSlot });
}
