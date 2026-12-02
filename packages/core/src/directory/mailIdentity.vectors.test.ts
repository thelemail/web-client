// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeenRecord } from './seen-idb';

const h = vi.hoisted(() => ({ seen: new Map<string, SeenRecord>() }));

vi.mock('./signing-key', async () => {
	const openpgp = await import('openpgp');
	const { default: vectors } = await import('../interop/vectors/mail-identity.json');
	const key = await openpgp.readKey({ armoredKey: vectors.directorySigningKey });
	return {
		DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED: vectors.directorySigningKey,
		DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX: key.getFingerprint()
	};
});
vi.mock('./seen-idb', () => ({
	getSeen: async (address: string) => h.seen.get(address) ?? null,
	upsertSeen: async (record: SeenRecord) => {
		h.seen.set(record.address, record);
	}
}));
vi.mock('./tlog/policy', () => ({ TLOG_POLICY: null }));
vi.mock('./tlog/state-idb', () => ({ tlogStateStore: {} }));
vi.mock('$core/api/accounts', () => ({ lookupAccount: vi.fn() }));

import vectors from '../interop/vectors/mail-identity.json';
import { verifyDirectoryLookup } from './verify';
import { DirectoryVerificationError } from './errors';

type Case = (typeof vectors.cases)[number];

function lookupOf(c: Case, mailIdentity: Case['mailIdentity'] | null = c.mailIdentity) {
	return {
		publicKeyArmored: c.publicKeyArmored,
		directoryStatementRaw: c.directoryStatementRaw,
		directorySignature: c.directorySignature,
		mailIdentity: mailIdentity ?? undefined
	};
}

async function codeOf(p: Promise<unknown>): Promise<string> {
	try {
		await p;
		return 'ok';
	} catch (e) {
		if (e instanceof DirectoryVerificationError) return e.code;
		throw e;
	}
}

beforeEach(() => h.seen.clear());

describe('mail identity vectors', () => {
	for (const c of vectors.cases) {
		it(c.name, async () => {
			expect(await codeOf(verifyDirectoryLookup(lookupOf(c), c.address))).toBe(c.web);
			if (c.web === 'ok') {
				expect(h.seen.get(c.address)?.mailIdentity).toEqual({ authorityEpoch: 1, delegationRevision: c.delegationRevision });
			} else {
				expect(h.seen.has(c.address)).toBe(false);
			}
		});
	}
});

describe('mail identity pins', () => {
	const ok = vectors.cases.find((c) => c.name === 'ok')!;

	it('accepts a recipient without a mail identity before one was seen', async () => {
		expect(await codeOf(verifyDirectoryLookup(lookupOf(ok, null), ok.address))).toBe('ok');
		expect(h.seen.get(ok.address)?.mailIdentity).toBeUndefined();
	});

	it('refuses a recipient whose mail identity disappears after it was pinned', async () => {
		await verifyDirectoryLookup(lookupOf(ok), ok.address);
		expect(await codeOf(verifyDirectoryLookup(lookupOf(ok, null), ok.address))).toBe('mail_identity_rolled_back');
	});

	it('refuses an older delegation revision than the pinned one', async () => {
		await verifyDirectoryLookup(lookupOf(ok), ok.address);
		const pinned = h.seen.get(ok.address)!;
		h.seen.set(ok.address, { ...pinned, mailIdentity: { authorityEpoch: 1, delegationRevision: 3 } });
		expect(await codeOf(verifyDirectoryLookup(lookupOf(ok), ok.address))).toBe('mail_identity_rolled_back');
	});

	it('asks before trusting an address that moved to another account, then ignores the old pin', async () => {
		const keyFingerprint = JSON.parse(atob(ok.directoryStatementRaw)).keyFingerprint;
		h.seen.set(ok.address, {
			address: ok.address,
			version: 1,
			keyFingerprint,
			accountId: '00000000-0000-4000-8000-000000000000',
			firstSeenAt: 0,
			lastSeenAt: 0,
			mailIdentity: { authorityEpoch: 9, delegationRevision: 9 }
		});
		expect(await codeOf(verifyDirectoryLookup(lookupOf(ok), ok.address, {}))).toBe('fingerprint_changed');
		expect(await codeOf(verifyDirectoryLookup(lookupOf(ok), ok.address, { acceptFingerprint: keyFingerprint }))).toBe('ok');
	});
});
