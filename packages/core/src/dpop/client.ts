import { platform } from '$platform';
import { keystore } from '$core/keystore/keystore-client';
import type { AttachmentDpop } from '$core/keystore/protocol';
import { recordServerDate, serverClockOffsetMs } from '$core/api/serverclock';
import type { TokenType } from '$core/api/types';

const SKEW_THRESHOLD_MS = 30_000;
const PENDING_PREFIX = 'pending:';

const nonces = new Map<string, string>();
let unavailableNoted = false;

async function accessTokenHash(token: string): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
	let bin = '';
	for (const b of digest) bin += String.fromCharCode(b);
	return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function originOf(url: string): string | null {
	try {
		return new URL(url).origin;
	} catch {
		return null;
	}
}

export function dpopEnabled(): boolean {
	return !platform.keystoreChannel && typeof platform.spawnKeystore === 'function';
}

export function schemeFor(tokenType: TokenType | null | undefined): TokenType {
	return tokenType === 'DPoP' ? 'DPoP' : 'Bearer';
}

export function observeResponse(url: string, headers: Headers): void {
	recordServerDate(headers.get('date'));
	const nonce = headers.get('dpop-nonce');
	const origin = nonce ? originOf(url) : null;
	if (nonce && origin) nonces.set(origin, nonce);
}

export function nonceFor(url: string): string | undefined {
	const origin = originOf(url);
	return origin ? nonces.get(origin) : undefined;
}

export function forgetNonces(): void {
	nonces.clear();
}

export function dpopClockOffsetMs(): number {
	const offset = serverClockOffsetMs();
	return Math.abs(offset) > SKEW_THRESHOLD_MS ? offset : 0;
}

export function nonceChallenge(status: number, headers: Headers, code?: string | null): boolean {
	if (status !== 400 && status !== 401) return false;
	if (code === 'use_dpop_nonce') return true;
	return /error="use_dpop_nonce"/.test(headers.get('www-authenticate') ?? '');
}

function noteUnavailable(err: unknown): void {
	if (unavailableNoted) return;
	unavailableNoted = true;
	console.warn('dpop: proofs unavailable', err);
}

export async function dpopProof(slot: string, htm: string, url: string, accessToken?: string | null): Promise<string | null> {
	if (!dpopEnabled()) return null;
	try {
		const ath = accessToken ? await accessTokenHash(accessToken) : undefined;
		const { proof } = await keystore.dpopProof({
			slot,
			htm,
			htu: url,
			ath,
			nonce: nonceFor(url),
			serverClockOffsetMs: dpopClockOffsetMs()
		});
		return proof;
	} catch (err) {
		noteUnavailable(err);
		return null;
	}
}

export async function attachmentDpop(slot: string, url: string, accessToken?: string | null): Promise<AttachmentDpop | undefined> {
	if (!dpopEnabled()) return undefined;
	return {
		slot,
		ath: accessToken ? await accessTokenHash(accessToken) : undefined,
		nonce: nonceFor(url),
		serverClockOffsetMs: dpopClockOffsetMs()
	};
}

export function pendingDpopSlot(id: string = crypto.randomUUID()): string {
	return PENDING_PREFIX + id;
}

export async function adoptDpopKey(from: string, to: string): Promise<void> {
	if (!dpopEnabled() || from === to) return;
	try {
		await keystore.dpopAdopt({ from, to });
	} catch (err) {
		console.warn('dpop: could not keep the sign-in key', err);
	}
}

export async function forgetDpopKey(slot: string): Promise<void> {
	if (!dpopEnabled()) return;
	try {
		await keystore.dpopForget({ slot });
	} catch (err) {
		console.warn('dpop: could not delete the key', err);
	}
}
