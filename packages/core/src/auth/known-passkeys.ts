import { b64decode, b64encode } from '$core/keystore/productkeys/encoding';
import type { PrfEvaluation } from './webauthn-prf';

const KEY = 'thelemail:passkeys';
const CREDENTIAL_ID = /^[A-Za-z0-9_-]{1,1366}$/;

interface Entry {
	accountId: string;
	credentialId: string;
	prfInput: string;
}

function valid(e: unknown): e is Entry {
	const { accountId, credentialId, prfInput } = (e ?? {}) as Partial<Entry>;
	if (typeof accountId !== 'string' || typeof credentialId !== 'string' || !CREDENTIAL_ID.test(credentialId)) return false;
	try {
		return b64decode(prfInput).length === 32;
	} catch {
		return false;
	}
}

function read(): Entry[] {
	try {
		const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(stored) ? stored.filter(valid) : [];
	} catch {
		return [];
	}
}

function write(entries: Entry[]): void {
	try {
		if (entries.length > 0) localStorage.setItem(KEY, JSON.stringify(entries));
		else localStorage.removeItem(KEY);
	} catch (err) {
		console.warn('passkeys: the local list was not updated', err);
	}
}

export const knownPasskeys = {
	evaluations(accountId?: string): PrfEvaluation[] {
		return read()
			.filter((e) => !accountId || e.accountId === accountId)
			.map((e) => ({ credentialId: e.credentialId, prfInput: b64decode(e.prfInput) }));
	},
	remember(accountId: string, { credentialId, prfInput }: PrfEvaluation): void {
		write([{ accountId, credentialId, prfInput: b64encode(prfInput) }, ...read().filter((e) => e.credentialId !== credentialId)]);
	},
	drop(credentialId: string): void {
		write(read().filter((e) => e.credentialId !== credentialId));
	},
	forget(accountId: string): void {
		write(read().filter((e) => e.accountId !== accountId));
	},
	clear(): void {
		write([]);
	}
};
