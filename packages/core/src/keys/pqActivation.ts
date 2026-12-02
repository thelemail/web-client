import { listMyAddresses } from '$core/api/addresses';
import { ApiCallError, type MeResponse } from '$core/api/types';
import { isReauthenticationRequired } from '$core/auth/reauth.svelte';
import { keystore } from '$core/keystore/keystore-client';
import { currentProduct, isAuthOrigin, isProductVault } from '$core/products';
import { accountKeys } from '$core/stores/accountKeys.svelte';
import { auth } from '$core/stores/session.svelte';
import { bytesToHex } from './encode';
import { addPostQuantumKey } from './pqKey';

export type PostQuantumActivation = 'switched' | 'blocked' | 'busy' | 'unavailable_here' | 'reauth_required' | 'failed';

const latest = new Map<string, MeResponse>();
const settled = new Set<string>();
const running = new Map<string, Promise<PostQuantumActivation>>();

export function postQuantumReady(me: Pick<MeResponse, 'pqKeyFingerprint' | 'pqAdmissionBlocker' | 'mailWriteProfile'>): boolean {
	return !me.pqKeyFingerprint && !me.pqAdmissionBlocker && me.mailWriteProfile !== 'mail-pq-v1';
}

export function attachPostQuantumActivation(): void {
	auth.attach({
		profileLoaded(me) {
			latest.set(me.accountId, me);
			void activateAutomatically(me.accountId);
		},
		vaultOpened(accountId) {
			void activateAutomatically(accountId);
		}
	});
}

async function refreshProductKeys(accountId: string, fingerprint: string): Promise<void> {
	if (typeof window === 'undefined') return;
	const local = await keystore.getPublicKey({ accountId, scope: 'internal-pq' }).catch(() => null);
	if (local?.ok && bytesToHex(local.fingerprint) === fingerprint.toLowerCase()) return;
	const marker = `thelemail:pq-refresh:${accountId}`;
	if (sessionStorage.getItem(marker) === fingerprint) return;
	sessionStorage.setItem(marker, fingerprint);
	const { startFor } = await import('$core/producthandoff/fallback');
	await startFor(accountId, window.location.pathname + window.location.search);
}

async function activateAutomatically(accountId: string): Promise<void> {
	const me = latest.get(accountId);
	if (me?.pqKeyFingerprint && currentProduct === 'app' && !isAuthOrigin && auth.mailOnlyFor(accountId)) {
		await refreshProductKeys(accountId, me.pqKeyFingerprint).catch((err) => console.warn('pq key: refresh failed', err));
		return;
	}
	if (!me || !postQuantumReady(me) || settled.has(accountId)) return;
	const outcome = await activate(accountId, false);
	if (outcome !== 'busy' && outcome !== 'switched') settled.add(accountId);
}

export async function settlePostQuantum(accountId: string): Promise<void> {
	await running.get(accountId)?.catch(() => undefined);
}

export function turnOnPostQuantum(accountId: string): Promise<PostQuantumActivation> {
	settled.delete(accountId);
	return activate(accountId, true);
}

function activate(accountId: string, interactive: boolean): Promise<PostQuantumActivation> {
	const existing = running.get(accountId);
	if (existing) return existing;
	const pending = withAccountLock(accountId, interactive, () => add(accountId, interactive)).finally(() =>
		running.delete(accountId)
	);
	running.set(accountId, pending);
	return pending;
}

async function withAccountLock(
	accountId: string,
	wait: boolean,
	fn: () => Promise<PostQuantumActivation>
): Promise<PostQuantumActivation> {
	if (typeof navigator === 'undefined' || !navigator.locks) return fn();
	return navigator.locks.request(`thelemail:pq-key:${accountId}`, { ifAvailable: !wait }, (lock) =>
		lock ? fn() : Promise.resolve<PostQuantumActivation>('busy')
	);
}

async function add(accountId: string, interactive: boolean): Promise<PostQuantumActivation> {
	if (isProductVault || auth.mailOnlyFor(accountId)) return 'unavailable_here';
	const status = await keystore.status().catch(() => null);
	const account = status?.accounts.find((a) => a.accountId === accountId);
	if (!account?.unlocked || account.authScheme !== 'opaque_v1' || account.mailOnly) return 'unavailable_here';
	const local = await keystore.getPublicKey({ accountId, scope: 'internal-pq' }).catch(() => null);
	if (local?.ok) return 'switched';
	try {
		const { addresses } = await listMyAddresses(accountId);
		const emails = [...addresses].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)).map((a) => a.email);
		const added = await addPostQuantumKey(accountId, emails, { skipReauth: !interactive });
		await auth.loadProfile(accountId);
		return added.ok ? 'switched' : 'failed';
	} catch (err) {
		if (isReauthenticationRequired(err)) return 'reauth_required';
		if (err instanceof ApiCallError && err.status === 409) {
			await accountKeys.load(accountId);
			await auth.loadProfile(accountId);
			return 'switched';
		}
		if (err instanceof ApiCallError && err.envelope?.error?.code === 'key_rotation_unavailable') {
			await auth.loadProfile(accountId);
			return 'blocked';
		}
		console.warn('pq key: activation failed', err);
		return 'failed';
	}
}
