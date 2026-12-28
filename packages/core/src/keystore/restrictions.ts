import type { ProfileId } from '../interop/generated/profile-ids';

export interface Restriction {
	create: boolean;
	decrypt: boolean;
	verify: boolean;
	newWriteCutoff: string;
	activeReadCutoff: string;
}

interface Restrictions {
	profiles: ReadonlyMap<string, Restriction>;
	nowSeconds: () => number;
}

export const PROFILE_STOPPED = 'crypto_profile_stopped';

export class ProfileStoppedError extends Error {
	constructor() {
		super(PROFILE_STOPPED);
		this.name = 'ProfileStoppedError';
	}
}

export function passStopped(err: unknown): void {
	if (err instanceof ProfileStoppedError) throw err;
}

let active: Restrictions | null = null;

export function restrictProfiles(profiles: Record<string, Restriction>, nowSeconds: () => number): void {
	active = { profiles: new Map(Object.entries(profiles)), nowSeconds };
}

export function denyNewWrites(): void {
	active = { profiles: new Map(), nowSeconds: () => 0 };
}

export function liftRestrictions(): void {
	active = null;
}

function passed(cutoff: string, nowSeconds: number): boolean {
	return cutoff !== '' && nowSeconds >= Date.parse(`${cutoff}T00:00:00Z`) / 1000;
}

export function createAllowed(id: ProfileId): boolean {
	if (!active) return true;
	const r = active.profiles.get(id);
	return r !== undefined && r.create && !passed(r.newWriteCutoff, active.nowSeconds());
}

export function readAllowed(id: ProfileId, use: 'decrypt' | 'verify'): boolean {
	const r = active?.profiles.get(id);
	return !active || !r || (r[use] && !passed(r.activeReadCutoff, active.nowSeconds()));
}

export function requireAllowed(id: ProfileId): void {
	if (!createAllowed(id)) throw new ProfileStoppedError();
}
