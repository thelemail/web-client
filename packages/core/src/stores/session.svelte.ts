import { browser } from '$app/env';
import { refreshAll } from '$app/navigation';
import { csrfStore, registerAuthRouter, registerLifecycleReconciler } from '$core/api/client';
import {
	refreshSession,
	logout as apiLogout,
	logoutAll as apiLogoutAll,
	getMe,
	getPersistentHalf
} from '$core/api/auth';
import {
	ApiCallError,
	type DeletionStatus,
	type KeyRotationBlocker,
	type LifecycleInfo,
	type MailWriteProfile,
	type MeResponse,
	type PqAdmissionBlocker,
	type PqOutdatedSession,
	type RefreshResponse,
	type TokenType
} from '$core/api/types';
import { keystore } from '$core/keystore/keystore-client';
import type { StatusResponse } from '$core/keystore/protocol';
import { accounts } from './accounts.svelte';
import {
	cachedAvatarUrl,
	cacheAccountAvatar,
	forgetAccountAvatar,
	forgetAllAvatars,
	hydrateAvatarCache
} from '$core/avatarCache.svelte';
import { knownPasskeys } from '$core/auth/known-passkeys';
import { platform } from '$platform';
import { currentProduct, isAuthOrigin } from '$core/products';

const REFRESH_SKEW_MS = 60_000;

function tokenSessionId(token: string): string | null {
	try {
		const part = token.split('.')[1] ?? '';
		const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='))) as { sid?: unknown };
		return typeof claims.sid === 'string' && /^[0-9a-f-]{36}$/.test(claims.sid) ? claims.sid : null;
	} catch {
		return null;
	}
}

export function sessionBase(accountId: string): string | undefined {
	return accounts.byId(accountId)?.sessionOrigin === 'host' ? window.location.origin : undefined;
}

interface TokenSlot {
	accessToken: string;
	accessTokenExpiresAt: number;
	tokenType: TokenType;
}

function proofRejected(err: unknown): boolean {
	return err instanceof ApiCallError && err.status === 400 && err.envelope?.error?.code === 'invalid_dpop_proof';
}

function sessionRefused(err: unknown): boolean {
	return err instanceof ApiCallError && (err.status === 401 || proofRejected(err));
}

interface ProfileSnapshot {
	email: string | null;
	serverEmail: string | null;
	fullName: string | null;
	avatarPath: string | null;
	defaultReplyAddressId: string | null;
	hasPersistent: boolean;
	vaultUnlocked: boolean;
	recoveryEnabled: boolean | null;
	profileLoadFailed: boolean;
	deletion: DeletionStatus | null;
	lifecycle: LifecycleInfo | null;
	keyRotationBlocker: KeyRotationBlocker | null;
	postQuantum: PostQuantumStatus | null;
	authOriginEnrolled: boolean;
	productKeysActive: boolean;
	mailOnly: boolean;
}

export interface PostQuantumStatus {
	writeProfile: MailWriteProfile;
	blocker: PqAdmissionBlocker | null;
	outdated: PqOutdatedSession[];
}

export type RecoveryState = 'unknown' | 'error' | 'set' | 'unset';

const emptyProfile = (): ProfileSnapshot => ({
	email: null,
	serverEmail: null,
	fullName: null,
	avatarPath: null,
	defaultReplyAddressId: null,
	hasPersistent: false,
	vaultUnlocked: false,
	recoveryEnabled: null,
	profileLoadFailed: false,
	deletion: null,
	lifecycle: null,
	keyRotationBlocker: null,
	postQuantum: null,
	authOriginEnrolled: false,
	productKeysActive: false,
	mailOnly: false
});

export interface SessionHooks {
	accountChanged?(accountId: string | null): void;
	sessionRevived?(accountId: string): void;
	vaultOpened?(accountId: string): void;
	woke?(): void;
	profileLoaded?(me: MeResponse): void;
}

export type SessionRecovery = (accountId: string, triedBase: string | undefined) => Promise<boolean>;

class SessionStore {
	#tokens = $state(new Map<string, TokenSlot>());
	#profiles = $state(new Map<string, ProfileSnapshot>());
	#currentId = $state<string | null>(null);
	#refreshing = new Map<string, Promise<boolean>>();
	#lost = $state(new Set<string>());
	#refreshTimer: ReturnType<typeof setTimeout> | null = null;
	#hooks: SessionHooks[] = [];
	#recovery: SessionRecovery | null = null;
	sessionRotations = $state(0);

	accessToken = $derived<string | null>(this.#tokens.get(this.#currentId ?? '')?.accessToken ?? null);
	accessTokenExpiresAt = $derived<number | null>(
		this.#tokens.get(this.#currentId ?? '')?.accessTokenExpiresAt ?? null
	);
	accountId = $derived<string | null>(this.#currentId);
	email = $derived<string | null>(this.#currentProfile().email);
	fullName = $derived<string | null>(this.#currentProfile().fullName);
	avatarUrl = $derived<string | null>(this.#currentId ? this.avatarUrlFor(this.#currentId) : null);
	defaultReplyAddressId = $derived<string | null>(
		this.#currentProfile().defaultReplyAddressId
	);
	vaultUnlocked = $derived<boolean>(this.#currentProfile().vaultUnlocked);
	hasPersistent = $derived<boolean>(this.#currentProfile().hasPersistent);
	recoveryEnabled = $derived<boolean | null>(this.#currentProfile().recoveryEnabled);
	recoveryState = $derived.by<RecoveryState>(() => {
		const p = this.#currentProfile();
		if (p.recoveryEnabled !== null) return p.recoveryEnabled ? 'set' : 'unset';
		return p.profileLoadFailed ? 'error' : 'unknown';
	});
	deletion = $derived<DeletionStatus | null>(this.#currentProfile().deletion);
	lifecycle = $derived<LifecycleInfo | null>(this.#currentProfile().lifecycle);

	isAuthenticated = $derived(
		this.accessToken !== null && (this.accessTokenExpiresAt ?? 0) > Date.now()
	);
	canEnterApp = $derived(this.isAuthenticated && this.vaultUnlocked);

	#subscribed = false;

	#currentProfile(): ProfileSnapshot {
		const id = this.#currentId;
		if (!id) return emptyProfile();
		return this.#profiles.get(id) ?? emptyProfile();
	}

	#getOrCreateProfile(accountId: string): ProfileSnapshot {
		const existing = this.#profiles.get(accountId);
		if (existing) return existing;
		this.#mutateProfile(accountId, (p) => p);
		return this.#profiles.get(accountId) ?? emptyProfile();
	}

	#mutateProfile(accountId: string, fn: (p: ProfileSnapshot) => ProfileSnapshot): void {
		const existing = this.#profiles.get(accountId) ?? emptyProfile();
		const next = fn(existing);
		const m = new Map(this.#profiles);
		m.set(accountId, next);
		this.#profiles = m;
	}

	attach(hooks: SessionHooks): void {
		this.#hooks.push(hooks);
	}

	registerSessionRecovery(recover: SessionRecovery | null): void {
		this.#recovery = recover;
	}

	async adoptHostSession(
		accountId: string,
		accessToken: string,
		expiresInSeconds: number,
		csrfToken?: string,
		tokenType?: TokenType
	): Promise<void> {
		const slot = accounts.byId(accountId);
		if (slot && slot.sessionOrigin !== 'host') await accounts.upsert({ ...slot, sessionOrigin: 'host' });
		this.addSession(accessToken, expiresInSeconds, accountId, csrfToken, tokenType);
		this.sessionRotations += 1;
		const mirror = platform.mirror;
		if (mirror) await mirror.setToken(accountId, accessToken).catch(() => {});
	}

	async syncVaultStatus(): Promise<void> {
		this.syncFromKeystoreStatus(await keystore.status());
	}

	vaultOpened(accountId: string): void {
		for (const h of this.#hooks) h.vaultOpened?.(accountId);
	}

	#emitAccountChanged(accountId: string | null): void {
		for (const h of this.#hooks) h.accountChanged?.(accountId);
	}

	syncFromKeystoreStatus(status: StatusResponse): void {
		for (const a of status.accounts) {
			this.#mutateProfile(a.accountId, (p) => ({
				...p,
				email: p.serverEmail ?? a.email,
				vaultUnlocked: a.unlocked,
				hasPersistent: a.hasPersistent,
				mailOnly: a.mailOnly ?? false
			}));
		}
	}

	async ensureVaultUnlocked(accountId: string): Promise<boolean> {
		const status = await keystore.status();
		this.syncFromKeystoreStatus(status);
		const acct = status.accounts.find((a) => a.accountId === accountId);
		if (acct?.unlocked) return true;
		if (!acct?.hasPersistent) return false;
		const base = sessionBase(accountId);
		if (base && !this.#tokens.has(accountId) && !(await this.tryRefresh(accountId))) return false;
		try {
			const { serverHalf } = await getPersistentHalf(accountId, base);
			const restored = await keystore.tryRestoreFromPersistent({ accountId, serverHalf });
			if (!restored.ok) {
				if (isAuthOrigin) await keystore.disablePersistent({ accountId });
				return false;
			}
			this.#mutateProfile(accountId, (p) => ({
				...p,
				vaultUnlocked: true,
				email: p.serverEmail ?? restored.email ?? p.email
			}));
			this.vaultOpened(accountId);
			return true;
		} catch (err) {
			if (isAuthOrigin && err instanceof ApiCallError && err.status === 401) {
				await keystore.disablePersistent({ accountId });
			}
			return false;
		}
	}

	async hydrate(): Promise<void> {
		if (!browser) return;
		this.subscribeOnce();
		await accounts.load();
		try {
			await hydrateAvatarCache();
		} catch (err) {
			console.warn('avatars: cache unavailable', err);
		}
		const s = await keystore.status();
		this.syncFromKeystoreStatus(s);
		if (!this.#currentId) {
			const fallback = accounts.lastActiveSlot;
			if (fallback !== null) {
				const rec = accounts.bySlot(fallback);
				if (rec) this.#currentId = rec.accountId;
			} else if (s.accounts[0]) {
				this.#currentId = s.accounts[0].accountId;
			}
		}
	}

	subscribeOnce(): void {
		if (this.#subscribed) return;
		this.#subscribed = true;
		keystore.subscribe((msg) => {
			if (msg.type === 'vaultChanged') {
				this.#mutateProfile(msg.accountId, (p) => ({
					...p,
					email: p.serverEmail ?? msg.email,
					vaultUnlocked: true
				}));
			} else if (msg.type === 'custodyChanged') {
				void this.syncVaultStatus().catch(() => {});
			} else if (msg.type === 'locked') {
				this.#mutateProfile(msg.accountId, (p) => ({ ...p, vaultUnlocked: false }));
				this.#dropToken(msg.accountId);
			} else if (msg.type === 'cleared') {
				this.#dropToken(msg.accountId);
				this.#unmarkLost(msg.accountId);
				const m = new Map(this.#profiles);
				m.delete(msg.accountId);
				this.#profiles = m;
				if (this.#currentId === msg.accountId) this.#currentId = null;
			} else if (msg.type === 'clearedAll') {
				this.#tokens = new Map();
				this.#lost = new Set();
				this.#profiles = new Map();
				this.#currentId = null;
			} else if (msg.type === 'persistentDisabled') {
				this.#mutateProfile(msg.accountId, (p) => ({ ...p, hasPersistent: false }));
			}
		});
	}

	adoptPreferredAccount(): void {
		const ranked = [...accounts.list].sort((a, b) => b.lastActiveAt - a.lastActiveAt);
		const preferred =
			ranked.find((r) => this.#profiles.get(r.accountId)?.vaultUnlocked) ?? ranked[0];
		if (preferred) this.#currentId = preferred.accountId;
	}

	activate(accountId: string): void {
		this.#unmarkLost(accountId);
		this.#currentId = accountId;
		this.#emitAccountChanged(accountId);
		this.#scheduleProactiveRefresh();
		void accounts.touch(accountId);
	}

	#dropToken(accountId: string): void {
		if (!this.#tokens.has(accountId)) return;
		const m = new Map(this.#tokens);
		m.delete(accountId);
		this.#tokens = m;
	}

	sessionLost(accountId: string | null): boolean {
		const id = accountId ?? this.#currentId;
		return id !== null && this.#lost.has(id);
	}

	#markLost(accountId: string): void {
		this.#dropToken(accountId);
		if (currentProduct === 'app' && !platform.keystoreChannel) void keystore.closeSearchSession({ accountId }).catch(() => undefined);
		if (this.#lost.has(accountId)) return;
		const s = new Set(this.#lost);
		s.add(accountId);
		this.#lost = s;
	}

	#unmarkLost(accountId: string): boolean {
		if (!this.#lost.has(accountId)) return false;
		const s = new Set(this.#lost);
		s.delete(accountId);
		this.#lost = s;
		return true;
	}

	addSession(
		accessToken: string,
		expiresInSeconds: number,
		accountId: string,
		csrfToken?: string,
		tokenType?: TokenType
	): void {
		const revived = this.#unmarkLost(accountId);
		csrfStore.remember(accountId, csrfToken);
		const m = new Map(this.#tokens);
		m.set(accountId, {
			accessToken,
			accessTokenExpiresAt: Date.now() + expiresInSeconds * 1000,
			tokenType: tokenType === 'DPoP' ? 'DPoP' : 'Bearer'
		});
		this.#tokens = m;
		this.#getOrCreateProfile(accountId);
		const sid = tokenSessionId(accessToken);
		if (sid && accounts.byId(accountId)?.sessionId !== sid) {
			void accounts.setSessionId(accountId, sid).catch(() => undefined);
		}
		if (accountId === this.#currentId) this.#scheduleProactiveRefresh();
		if (revived) for (const h of this.#hooks) h.sessionRevived?.(accountId);
	}

	async adoptRotatedSession(session: RefreshResponse): Promise<void> {
		const { accessToken, expiresInSeconds, accountId, csrfToken, tokenType } = session;
		this.addSession(accessToken, expiresInSeconds, accountId, csrfToken, tokenType);
		this.sessionRotations += 1;
		const mirror = platform.mirror;
		if (mirror) await mirror.setToken(accountId, accessToken).catch(() => {});
		if (platform.session && this.#profiles.get(accountId)?.hasPersistent) {
			try {
				await platform.session.persist(accountId);
			} catch (err) {
				console.warn('auth: could not persist the rotated native session', err);
			}
		}
	}

	forgetSession(accountId: string): void {
		this.#dropToken(accountId);
	}

	setSession(accessToken: string, expiresInSeconds: number, accountId: string, tokenType?: TokenType): void {
		this.addSession(accessToken, expiresInSeconds, accountId, undefined, tokenType);
		this.activate(accountId);
	}

	getAccessToken(accountId: string | null): string | null {
		if (!accountId) return this.#tokens.get(this.#currentId ?? '')?.accessToken ?? null;
		return this.#tokens.get(accountId)?.accessToken ?? null;
	}

	getTokenType(accountId: string | null): TokenType | null {
		return this.#tokens.get(accountId ?? this.#currentId ?? '')?.tokenType ?? null;
	}

	async tryRefresh(accountId?: string): Promise<boolean> {
		const id = accountId ?? this.#currentId;
		if (!id) return false;
		if (this.#lost.has(id)) return false;
		const inflight = this.#refreshing.get(id);
		if (inflight) return inflight;
		const p = (async () => {
			const base = sessionBase(id);
			let outcome = await this.#refreshOnce(id, base);
			if (outcome === 'proof') outcome = await this.#refreshOnce(id, base);
			if (outcome === 'ok') return true;
			if (outcome === 'failed') return false;
			if (this.#recovery && (await this.#recovery(id, base).catch(() => false))) {
				outcome = await this.#refreshOnce(id, sessionBase(id));
				if (outcome === 'ok') return true;
				if (outcome === 'failed') return false;
			}
			this.#markLost(id);
			return false;
		})();
		this.#refreshing.set(id, p);
		try {
			return await p;
		} finally {
			this.#refreshing.delete(id);
		}
	}

	async #refreshOnce(accountId: string, base: string | undefined): Promise<'ok' | 'failed' | 'refused' | 'proof'> {
		try {
			const res = await refreshSession(accountId, base);
			this.addSession(res.accessToken, res.expiresInSeconds, res.accountId, res.csrfToken, res.tokenType);
			return 'ok';
		} catch (err) {
			if (proofRejected(err)) return 'proof';
			return sessionRefused(err) ? 'refused' : 'failed';
		}
	}

	async ensureFreshToken(accountId: string | null): Promise<void> {
		const id = accountId ?? this.#currentId;
		if (!id) return;
		const slot = this.#tokens.get(id);
		if (slot && slot.accessTokenExpiresAt - REFRESH_SKEW_MS > Date.now()) return;
		await this.tryRefresh(id);
	}

	#scheduleProactiveRefresh(): void {
		if (!browser) return;
		if (this.#refreshTimer) {
			clearTimeout(this.#refreshTimer);
			this.#refreshTimer = null;
		}
		const id = this.#currentId;
		if (!id) return;
		const slot = this.#tokens.get(id);
		if (!slot) return;
		const delay = Math.max(0, slot.accessTokenExpiresAt - Date.now() - REFRESH_SKEW_MS);
		this.#refreshTimer = setTimeout(() => {
			void this.ensureFreshToken(id);
		}, delay);
	}

	wake(): void {
		void this.ensureFreshToken(this.#currentId);
		for (const h of this.#hooks) h.woke?.();
	}

	async loadProfile(accountId?: string): Promise<boolean> {
		const id = accountId ?? this.#currentId;
		if (!id) return false;
		try {
			const me = await getMe(id);
			this.applyMe(me);
			return true;
		} catch {
			this.#mutateProfile(id, (p) => ({ ...p, profileLoadFailed: true }));
			return false;
		}
	}

	applyMe(me: MeResponse): void {
		const id = me.accountId;
		this.#mutateProfile(id, (p) => ({
			...p,
			email: me.email,
			serverEmail: me.email,
			fullName: me.fullName,
			avatarPath: me.avatarPath || null,
			defaultReplyAddressId: me.defaultReplyAddressId ?? null,
			recoveryEnabled: me.recoveryEnabled ?? null,
			profileLoadFailed: false,
			deletion: me.deletion ?? null,
			lifecycle: me.lifecycle ?? null,
			keyRotationBlocker: me.keyRotationBlocker ?? null,
			postQuantum: {
				writeProfile: me.mailWriteProfile ?? (me.pqKeyFingerprint ? 'mail-pq-v1' : 'mail-classic-v1'),
				blocker: me.pqAdmissionBlocker ?? null,
				outdated: me.pqOutdatedSessions ?? []
			},
			authOriginEnrolled: me.authOriginEnrolled ?? false,
			productKeysActive: me.productKeysActive ?? false
		}));
		for (const h of this.#hooks) h.profileLoaded?.(me);
		void cacheAccountAvatar(id, me.avatarPath || null);
		const slot = accounts.byId(id);
		if (slot && slot.email !== me.email) void accounts.setEmail(id, me.email);
	}

	emailFor(accountId: string): string | null {
		return this.#profiles.get(accountId)?.email ?? null;
	}

	reconcilePrimaryEmail(accountId: string, email: string): void {
		const current = this.emailFor(accountId);
		if (current === null || current.toLowerCase() === email.toLowerCase()) return;
		void this.loadProfile(accountId);
	}

	avatarUrlFor(accountId: string): string | null {
		return cachedAvatarUrl(accountId);
	}

	markRecoveryEnabled(accountId: string): void {
		this.#mutateProfile(accountId, (p) => ({ ...p, recoveryEnabled: true }));
	}

	recoveryEnabledFor(accountId: string): boolean | null {
		return this.#profiles.get(accountId)?.recoveryEnabled ?? null;
	}

	mailOnlyFor(accountId: string | null): boolean {
		const p = this.#profiles.get(accountId ?? this.#currentId ?? '');
		return (p?.mailOnly ?? false) || (!isAuthOrigin && (p?.productKeysActive ?? false));
	}

	authOriginEnrolledFor(accountId: string): boolean {
		return this.#profiles.get(accountId)?.authOriginEnrolled ?? false;
	}

	postQuantumFor(accountId: string): PostQuantumStatus | null {
		return this.#profiles.get(accountId)?.postQuantum ?? null;
	}

	keyRotationBlockerFor(accountId: string): KeyRotationBlocker | null {
		return this.#profiles.get(accountId)?.keyRotationBlocker ?? null;
	}

	fullNameFor(accountId: string): string | null {
		return this.#profiles.get(accountId)?.fullName ?? null;
	}

	async loadSignedInProfiles(): Promise<void> {
		await Promise.all(
			accounts.list
				.filter((rec) => this.#tokens.has(rec.accountId))
				.map(async (rec) => {
					await this.ensureFreshToken(rec.accountId);
					await this.loadProfile(rec.accountId);
				})
		);
	}

	vaultUnlockedFor(accountId: string): boolean {
		return this.#profiles.get(accountId)?.vaultUnlocked ?? false;
	}

	sessionIdFor(accountId: string): string | null {
		const token = this.#tokens.get(accountId)?.accessToken;
		return (token ? tokenSessionId(token) : null) ?? accounts.byId(accountId)?.sessionId ?? null;
	}

	hasPersistentFor(accountId: string): boolean {
		return this.#profiles.get(accountId)?.hasPersistent ?? false;
	}

	deletionFor(accountId: string): DeletionStatus | null {
		return this.#profiles.get(accountId)?.deletion ?? null;
	}

	lifecycleFor(accountId: string): LifecycleInfo | null {
		return this.#profiles.get(accountId)?.lifecycle ?? null;
	}

	async logoutAccount(accountId: string): Promise<void> {
		try {
			await apiLogout(accountId, sessionBase(accountId));
		} catch {
		}
		this.#dropToken(accountId);
		this.#unmarkLost(accountId);
		csrfStore.forget(accountId);
		await keystore.clear({ accountId });
		await forgetAccountAvatar(accountId);
		knownPasskeys.forget(accountId);
		if (platform.session) {
			try {
				await platform.session.forget(accountId);
			} catch (err) {
				console.warn('session: could not clear native state', err);
			}
		}
		await accounts.remove(accountId);
		const m = new Map(this.#profiles);
		m.delete(accountId);
		this.#profiles = m;
		if (this.#currentId === accountId) {
			this.#currentId = null;
			this.#emitAccountChanged(null);
		}
	}

	async logout(): Promise<void> {
		const id = this.#currentId;
		if (id) await this.logoutAccount(id);
	}

	async logoutAll(): Promise<void> {
		try {
			await apiLogoutAll(this.#currentId ?? undefined);
		} catch {
		}
		csrfStore.clear();
		this.#tokens = new Map();
		this.#lost = new Set();
		await keystore.clearAll();
		await forgetAllAvatars();
		knownPasskeys.clear();
		if (platform.session) {
			for (const rec of accounts.list) {
				try {
					await platform.session.forget(rec.accountId);
				} catch (err) {
					console.warn('session: could not clear native state', err);
				}
			}
		}
		await accounts.clear();
		this.#profiles = new Map();
		this.#currentId = null;
		this.#emitAccountChanged(null);
	}
}

export const auth = new SessionStore();

if (browser) {
	registerAuthRouter({
		currentAccountId: () => auth.accountId,
		getAccessToken: (accountId) => auth.getAccessToken(accountId),
		getTokenType: (accountId) => auth.getTokenType(accountId),
		ensureFreshToken: (accountId) => auth.ensureFreshToken(accountId),
		isSessionLost: (accountId) => auth.sessionLost(accountId),
		onUnauthorized: (accountId) => auth.tryRefresh(accountId ?? undefined)
	});

	registerLifecycleReconciler({
		onLifecycleError: (_code, accountId) => {
			void (async () => {
				if (accountId) await auth.loadProfile(accountId);
				await refreshAll();
			})();
		}
	});

	const wake = () => auth.wake();
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') wake();
	});
	window.addEventListener('focus', wake);
	window.addEventListener('online', wake);
}
