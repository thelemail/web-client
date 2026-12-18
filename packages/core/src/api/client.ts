import { PUBLIC_API_BASE_URL, PUBLIC_SUBMISSION_BASE_URL } from '$app/env/public';
import { version } from '$app/env';
import { platform } from '$platform';
import { deviceId } from '$core/realtime/device';
import type { Transport } from '$core/platform/types';
import { ApiCallError, type ErrorEnvelope, type TokenType } from './types';
import { clientUpdate } from '$core/stores/clientUpdate.svelte';
import { attachmentDpop, dpopProof, nonceChallenge, observeResponse, schemeFor } from '$core/dpop/client';
import type { AttachmentDpop } from '$core/keystore/protocol';

let transport: Transport = platform.transport ?? ((url, init) => fetch(url, init));

export function registerTransport(t: Transport) {
	transport = t;
}

export interface AuthRouter {
	currentAccountId(): string | null;
	getAccessToken(accountId: string | null): string | null;
	getTokenType?(accountId: string | null): TokenType | null;
	ensureFreshToken?(accountId: string | null): Promise<void>;
	isSessionLost?(accountId: string | null): boolean;
	onUnauthorized(accountId: string | null): Promise<boolean>;
}

let authRouter: AuthRouter | null = null;

export function registerAuthRouter(r: AuthRouter) {
	authRouter = r;
}

export interface AuthTokenSource {
	getAccessToken(): string | null;
	onUnauthorized(): Promise<boolean>;
}

export function registerAuthTokenSource(src: AuthTokenSource) {
	registerAuthRouter({
		currentAccountId: () => null,
		getAccessToken: () => src.getAccessToken(),
		onUnauthorized: () => src.onUnauthorized()
	});
}

export type ReauthHandler = (accountId: string) => Promise<boolean>;

let reauthHandler: ReauthHandler | null = null;

export function registerReauthHandler(h: ReauthHandler | null) {
	reauthHandler = h;
}

export interface LifecycleReconciler {
	onLifecycleError(code: 'read_only' | 'account_suspended', accountId: string | null): void;
}

let lifecycleReconciler: LifecycleReconciler | null = null;

export function registerLifecycleReconciler(r: LifecycleReconciler) {
	lifecycleReconciler = r;
}

interface FetchOptions {
	method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
	body?: unknown;
	skipAuth?: boolean;
	skipRetryOnUnauthorized?: boolean;
	skipReauth?: boolean;
	baseUrl?: string;
	accountId?: string;
	headers?: Record<string, string>;
	keepalive?: boolean;
	csrf?: boolean;
	withStatus?: boolean;
	dpopSlot?: string;
}

export interface StatusResponse<T> {
	status: number;
	body: T;
	retryAfterSeconds: number | null;
}

const csrfTokens = new Map<string, string>();

export const csrfStore = {
	remember(accountId: string, token: string | undefined | null) {
		if (token) csrfTokens.set(accountId, token);
	},
	forget(accountId: string) {
		csrfTokens.delete(accountId);
	},
	clear() {
		csrfTokens.clear();
	}
};

const STEP_UP_GRANT_HEADER = 'X-Step-Up-Grant';

async function bodyDigest(body: BodyInit | null | undefined): Promise<string> {
	const bytes = new TextEncoder().encode(typeof body === 'string' ? body : '');
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
	return btoa(String.fromCharCode(...digest));
}

export async function apiFetch<T>(path: string, opts: FetchOptions = {}): Promise<T> {
	return doFetch<T>(path, opts, false, false);
}

export function apiFetchWithStatus<T>(path: string, opts: FetchOptions = {}): Promise<StatusResponse<T>> {
	return doFetch<StatusResponse<T>>(path, { ...opts, withStatus: true }, false, false);
}

function retryAfterOf(resp: Response, body: unknown): number | null {
	const header = Number(resp.headers.get('retry-after'));
	if (Number.isFinite(header) && header > 0) return header;
	const fromBody = (body as ErrorEnvelope | null)?.error?.retryAfterSeconds;
	return typeof fromBody === 'number' && fromBody > 0 ? fromBody : null;
}

export async function submissionFetch<T>(path: string, opts: FetchOptions = {}): Promise<T> {
	return doFetch<T>(path, { ...opts, baseUrl: PUBLIC_SUBMISSION_BASE_URL }, false, false);
}

export interface UploadOptions {
	signal?: AbortSignal;
	onProgress?: (fraction: number) => void;
	accountId?: string;
}

export async function submissionUpload<T>(
	path: string,
	body: Blob,
	contentType: string,
	opts: UploadOptions = {},
	retried = false,
	nonced = false
): Promise<T> {
	const base = PUBLIC_SUBMISSION_BASE_URL.replace(/\/$/, '');
	if (!path.startsWith('/') || path.startsWith('//')) {
		throw new Error('submission upload path must be relative to the submission origin');
	}
	const accountId = resolveAccountId(opts.accountId);
	const url = base + path;
	const headers: Record<string, string> = {
		'Content-Type': contentType,
		...(await authHeaders({ accountId, withAuth: true, htm: 'PUT', url }))
	};
	const resp = await platform.submissionUpload(url, body, headers, {
		signal: opts.signal,
		onProgress: opts.onProgress
	});
	observeResponse(url, resp.headers);
	const parsed = (resp.headers.get('content-type') ?? '').includes('application/json')
		? await resp.json()
		: null;
	if (resp.ok) return parsed as T;
	if (!nonced && headers.DPoP && nonceChallenge(resp.status, resp.headers, (parsed as ErrorEnvelope)?.error?.code)) {
		return submissionUpload<T>(path, body, contentType, opts, retried, true);
	}
	if (resp.status === 401 && !retried && authRouter && (await authRouter.onUnauthorized(accountId))) {
		return submissionUpload<T>(path, body, contentType, opts, true, nonced);
	}
	noteErrorCode(resp.status, (parsed as ErrorEnvelope)?.error?.code);
	throw new ApiCallError(
		resp.status,
		(parsed as ErrorEnvelope) ?? null,
		(parsed as ErrorEnvelope)?.error?.message ?? `HTTP ${resp.status}`
	);
}

function resolveAccountId(explicit: string | undefined): string | null {
	if (explicit) return explicit;
	return authRouter?.currentAccountId() ?? null;
}

interface AuthRequest {
	accountId: string | null;
	withAuth: boolean;
	htm: string;
	url: string;
	dpopSlot?: string | null;
}

interface Credentials {
	headers: Record<string, string>;
	token: string | null;
	slot: string | null;
}

async function credentials(req: AuthRequest): Promise<Credentials> {
	const headers: Record<string, string> = { 'X-Device-Id': deviceId(), 'X-Client-Version': version };
	if (req.accountId) headers['X-Account-Id'] = req.accountId;
	let token: string | null = null;
	if (req.withAuth && authRouter) {
		if (authRouter.isSessionLost?.(req.accountId)) throw new ApiCallError(401, null, 'HTTP 401');
		await authRouter.ensureFreshToken?.(req.accountId);
		token = authRouter.getAccessToken(req.accountId);
		if (token) headers['Authorization'] = `${schemeFor(authRouter.getTokenType?.(req.accountId))} ${token}`;
	}
	const slot = req.dpopSlot ?? (req.withAuth ? req.accountId : null);
	return { headers, token, slot };
}

async function authHeaders(req: AuthRequest): Promise<Record<string, string>> {
	const { headers, token, slot } = await credentials(req);
	const proof = slot ? await dpopProof(slot, req.htm, req.url, token) : null;
	if (proof) headers['DPoP'] = proof;
	else if (headers['Authorization']?.startsWith('DPoP ')) throw new TypeError('dpop: no proof for a bound token');
	return headers;
}

export function apiUrl(path: string): string {
	if (!path.startsWith('/') || path.startsWith('//')) {
		throw new Error('api path must be relative to the api origin');
	}
	return PUBLIC_API_BASE_URL.replace(/\/$/, '') + path;
}

export interface BlobRequest {
	headers: Record<string, string>;
	dpop?: AttachmentDpop;
}

export async function blobRequest(url: string, accountId?: string): Promise<BlobRequest> {
	const { headers, token, slot } = await credentials({ accountId: resolveAccountId(accountId), withAuth: true, htm: 'GET', url });
	const dpop = slot ? await attachmentDpop(slot, url, token) : undefined;
	return dpop ? { headers, dpop } : { headers };
}

function noteErrorCode(status: number, code: string | undefined) {
	if (status === 426 && code === 'client_update_required') clientUpdate.mark();
}

async function errorFrom(resp: Response): Promise<ApiCallError> {
	const parsed = (resp.headers.get('content-type') ?? '').includes('application/json')
		? ((await resp.json().catch(() => null)) as ErrorEnvelope | null)
		: null;
	noteErrorCode(resp.status, parsed?.error?.code);
	return new ApiCallError(resp.status, parsed, parsed?.error?.message ?? `HTTP ${resp.status}`, retryAfterOf(resp, parsed));
}

export interface BlobFetchOptions {
	accountId?: string;
	signal?: AbortSignal;
}

export async function apiBlobFetch(path: string, opts: BlobFetchOptions = {}, retried = false, nonced = false): Promise<Response> {
	const accountId = resolveAccountId(opts.accountId);
	const url = apiUrl(path);
	const headers = await authHeaders({ accountId, withAuth: true, htm: 'GET', url });
	const resp = await transport(
		url,
		{ method: 'GET', credentials: 'include', headers, signal: opts.signal },
		'api'
	);
	observeResponse(url, resp.headers);
	if (resp.ok) return resp;
	if (!nonced && headers.DPoP && nonceChallenge(resp.status, resp.headers)) {
		return apiBlobFetch(path, opts, retried, true);
	}
	if (resp.status === 401 && !retried && authRouter && (await authRouter.onUnauthorized(accountId))) {
		return apiBlobFetch(path, opts, true, nonced);
	}
	throw await errorFrom(resp);
}

export interface RawRequest {
	method: 'POST' | 'PUT';
	body: BodyInit;
	contentType: string;
	headers?: Record<string, string>;
}

export async function apiRawFetch(
	path: string,
	request: RawRequest,
	opts: BlobFetchOptions = {},
	retried = false,
	nonced = false
): Promise<Response> {
	const accountId = resolveAccountId(opts.accountId);
	const url = apiUrl(path);
	const headers: Record<string, string> = {
		...request.headers,
		'Content-Type': request.contentType,
		...(await authHeaders({ accountId, withAuth: true, htm: request.method, url }))
	};
	const resp = await transport(
		url,
		{ method: request.method, credentials: 'include', headers, body: request.body, signal: opts.signal },
		'api'
	);
	observeResponse(url, resp.headers);
	if (resp.ok) return resp;
	if (!nonced && headers.DPoP && nonceChallenge(resp.status, resp.headers)) {
		return apiRawFetch(path, request, opts, retried, true);
	}
	if (resp.status === 401 && !retried && authRouter && (await authRouter.onUnauthorized(accountId))) {
		return apiRawFetch(path, request, opts, true, nonced);
	}
	throw await errorFrom(resp);
}

const blobPutRetryable = new Set([429, 503]);
const blobPutAttempts = 5;

function retryDelay(resp: Response, attempt: number): number {
	const after = Number(resp.headers.get('retry-after'));
	if (Number.isFinite(after) && after > 0) return Math.min(after, 30) * 1000;
	return Math.min(1000 * 2 ** attempt, 8000);
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new DOMException('aborted', 'AbortError'));
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(new DOMException('aborted', 'AbortError'));
			},
			{ once: true }
		);
	});
}

export async function apiBlobPut(path: string, body: Blob, opts: UploadOptions = {}): Promise<void> {
	const accountId = resolveAccountId(opts.accountId);
	const url = apiUrl(path);
	let refreshed = false;
	let nonced = false;
	for (let attempt = 0; ; attempt++) {
		const headers: Record<string, string> = {
			'Content-Type': 'application/octet-stream',
			...(await authHeaders({ accountId, withAuth: true, htm: 'PUT', url }))
		};
		const resp = await platform.blobPut(url, body, headers, {
			signal: opts.signal,
			onProgress: opts.onProgress
		});
		observeResponse(url, resp.headers);
		if (resp.ok) return;
		if (!nonced && headers.DPoP && nonceChallenge(resp.status, resp.headers)) {
			nonced = true;
			continue;
		}
		if (resp.status === 401 && !refreshed && authRouter && (await authRouter.onUnauthorized(accountId))) {
			refreshed = true;
			continue;
		}
		if (blobPutRetryable.has(resp.status) && attempt + 1 < blobPutAttempts) {
			await pause(retryDelay(resp, attempt), opts.signal);
			continue;
		}
		throw await errorFrom(resp);
	}
}

async function doFetch<T>(
	path: string,
	opts: FetchOptions,
	retried: boolean,
	reauthed: boolean,
	nonced = false
): Promise<T> {
	const base = (opts.baseUrl ?? PUBLIC_API_BASE_URL).replace(/\/$/, '');
	const url = base + path;
	const headers: Record<string, string> = { ...opts.headers };
	const init: RequestInit = {
		method: opts.method ?? 'GET',
		credentials: 'include',
		headers
	};
	if (opts.body !== undefined) {
		headers['Content-Type'] = 'application/json';
		init.body = JSON.stringify(opts.body);
	}
	if (opts.keepalive) init.keepalive = true;
	const accountId = resolveAccountId(opts.accountId);
	Object.assign(
		headers,
		await authHeaders({
			accountId,
			withAuth: !opts.skipAuth,
			htm: init.method as string,
			url,
			dpopSlot: opts.dpopSlot ?? (opts.skipAuth ? opts.accountId : undefined)
		})
	);
	const csrf = opts.csrf && accountId ? csrfTokens.get(accountId) : undefined;
	if (csrf) headers['X-CSRF-Token'] = csrf;

	const kind = base === PUBLIC_SUBMISSION_BASE_URL.replace(/\/$/, '') ? 'submission' : 'api';
	const resp = await transport(url, init, kind);
	observeResponse(url, resp.headers);
	if (resp.status === 204) {
		return (opts.withStatus ? { status: 204, body: undefined, retryAfterSeconds: null } : undefined) as T;
	}
	const contentType = resp.headers.get('content-type') ?? '';
	const body = contentType.includes('application/json') ? await resp.json() : null;
	if (resp.ok) {
		if (opts.withStatus) return { status: resp.status, body, retryAfterSeconds: retryAfterOf(resp, body) } as T;
		return body as T;
	}
	const code = (body as ErrorEnvelope)?.error?.code;
	if (!nonced && headers['DPoP'] && nonceChallenge(resp.status, resp.headers, code)) {
		return doFetch<T>(path, opts, retried, reauthed, true);
	}
	if (
		resp.status === 401 &&
		!retried &&
		!opts.skipRetryOnUnauthorized &&
		!opts.skipAuth &&
		authRouter
	) {
		const refreshed = await authRouter.onUnauthorized(accountId);
		if (refreshed) {
			return doFetch<T>(path, opts, true, reauthed, nonced);
		}
	}
	if (
		code === 'reauthentication_required' &&
		!reauthed &&
		!opts.skipReauth &&
		!opts.skipAuth &&
		accountId &&
		reauthHandler &&
		(await reauthHandler(accountId))
	) {
		return doFetch<T>(path, opts, retried, true, nonced);
	}
	if (code === 'step_up_grant_required' && !opts.headers?.[STEP_UP_GRANT_HEADER] && accountId) {
		const { grant } = await doFetch<{ grant: string }>(
			'/v1/auth/step-up/grants',
			{
				method: 'POST',
				accountId,
				body: {
					method: init.method,
					path: path.split('?')[0],
					bodyDigest: await bodyDigest(init.body)
				}
			},
			false,
			false
		);
		return doFetch<T>(
			path,
			{ ...opts, headers: { ...opts.headers, [STEP_UP_GRANT_HEADER]: grant } },
			retried,
			reauthed,
			nonced
		);
	}
	noteErrorCode(resp.status, code);
	if ((code === 'read_only' || code === 'account_suspended') && lifecycleReconciler) {
		lifecycleReconciler.onLifecycleError(code, accountId);
	}
	throw new ApiCallError(
		resp.status,
		(body as ErrorEnvelope) ?? null,
		(body as ErrorEnvelope)?.error?.message ?? `HTTP ${resp.status}`,
		retryAfterOf(resp, body)
	);
}
