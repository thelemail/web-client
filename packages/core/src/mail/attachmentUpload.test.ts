import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
	keys: {} as Record<string, string>,
	failures: {} as Record<string, string>,
	accepted: [] as { email: string; acceptFingerprint?: string }[],
	encrypted: [] as string[],
	slots: [] as { role: string; recipientAccountId?: string; keyFingerprint: string }[],
	puts: [] as string[],
	putErrors: [] as Error[],
	self: { armored: 'me', fingerprint: new Uint8Array(20) }
}));

vi.mock('openpgp', () => ({
	readKey: async ({ armoredKey }: { armoredKey: string }) => ({
		getFingerprint: () => armoredKey.replace(/[^0-9a-f]/g, '').padEnd(40, '0').slice(0, 40)
	})
}));
vi.mock('$core/directory/lookup', async () => {
	const { ApiCallError } = await import('$core/api/types');
	return {
		lookupDirectory: async (email: string) => {
			const key = h.keys[email];
			if (!key) throw new ApiCallError(404, null, 'not found');
			return { accountId: `acct-${email.split('@')[0]}`, email, fullName: '', publicKeyArmored: key };
		}
	};
});
vi.mock('$core/api/accounts', async () => {
	const { lookupDirectory } = await import('$core/directory/lookup');
	return { lookupAccount: lookupDirectory };
});
vi.mock('$core/directory/verify', async () => {
	const { DirectoryVerificationError } = await import('$core/directory/errors');
	return {
		DirectoryVerificationError,
		verifyDirectoryLookup: async (
			lookup: { email: string; accountId: string; publicKeyArmored: string },
			_: string,
			opts: { acceptFingerprint?: string } = {}
		) => {
			h.accepted.push({ email: lookup.email, acceptFingerprint: opts.acceptFingerprint });
			const code = h.failures[lookup.email];
			if (code && !(code === 'fingerprint_changed' && opts.acceptFingerprint === lookup.publicKeyArmored)) {
				throw new DirectoryVerificationError(code as never, code);
			}
			return { statement: { accountId: lookup.accountId } };
		}
	};
});
vi.mock('$core/directory/read-delegation', () => ({ verifyReadDelegate: async () => ({}) }));
vi.mock('$core/directory/signing-key', () => ({ DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX: '' }));
vi.mock('$core/keystore/keystore-client', () => ({
	keystore: {
		subscribe: () => () => {},
		getPublicKey: async () => ({ ok: true, publicKeyArmored: h.self.armored, fingerprint: h.self.fingerprint }),
		encrypt: async ({ recipientPublicKeyArmored }: { recipientPublicKeyArmored: string }) => {
			h.encrypted.push(recipientPublicKeyArmored);
			return { ok: true, ciphertext: new TextEncoder().encode(`for ${recipientPublicKeyArmored}`) };
		}
	}
}));
vi.mock('$core/stores/accountKeys.svelte', () => ({ accountKeys: { confirm: async () => null } }));
vi.mock('$core/stores/auth.svelte', () => ({
	auth: { accountId: 'acct-me', email: 'me@thelemail.test', fullName: 'Me' }
}));
vi.mock('./signaturePack', () => ({
	packBodyForSend: async (bodyHtml: string | undefined) => ({ bodyHtml, relatedParts: [] })
}));
vi.mock('$core/api/messages', () => ({
	issueAttachmentUploadUrls: async (req: { slots: ({ slotId: string } & (typeof h.slots)[number])[] }) => {
		h.slots.push(...req.slots);
		return {
			slots: req.slots.map((s) => ({
				slotId: s.slotId,
				objectKey: `obj-${s.slotId}`,
				putPath: `/v1/attachments/uploads?objectKey=obj-${s.slotId}`
			}))
		};
	}
}));
vi.mock('$core/api/client', () => ({
	apiBlobPut: async (path: string) => {
		const fail = h.putErrors.shift();
		if (fail) throw fail;
		h.puts.push(path);
	}
}));

import { UploadOrchestrator, uploadFailure, type Attachment } from './attachmentUpload';
import { ApiCallError } from '$core/api/types';
import { bytesToB64, hexToBytes } from '$core/keys/encode';
import { forgetSenderKeys } from './senderKeyCache';

function fingerprintOf(key: string): string {
	return bytesToB64(hexToBytes(key.replace(/[^0-9a-f]/g, '').padEnd(40, '0').slice(0, 40)));
}

function attachment(): Attachment {
	return {
		id: crypto.randomUUID(),
		file: new File([new Uint8Array([1, 2, 3])], 'a.bin', { type: 'application/octet-stream' }),
		status: 'queued',
		progress: 0,
		disposition: 'attachment'
	};
}

async function uploaded(orchestrator: UploadOrchestrator, recipients: string[] = []): Promise<Attachment> {
	const att = attachment();
	await orchestrator.startUpload(att, recipients, 0);
	expect(att.status).toBe('ready');
	reset();
	return att;
}

function reset() {
	h.accepted.length = 0;
	h.encrypted.length = 0;
	h.slots.length = 0;
	h.puts.length = 0;
}

beforeEach(() => {
	h.keys = { 'ada@thelemail.test': 'key-ada-1', 'bob@thelemail.test': 'key-bob-1' };
	h.failures = {};
	h.putErrors = [];
	h.self = { armored: 'me', fingerprint: new Uint8Array(20) };
	forgetSenderKeys('acct-me');
	reset();
});

describe('recipient attachment copies', () => {
	it('encrypts and uploads nothing for a recipient whose key fails directory verification', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator);
		h.failures['ada@thelemail.test'] = 'signature_invalid';

		await expect(
			orchestrator.ensureRecipientCopies([att], ['ada@thelemail.test'])
		).rejects.toMatchObject({ code: 'directory_verification_failed' });
		expect(h.encrypted).toEqual([]);
		expect(h.slots).toEqual([]);
		expect(h.puts).toEqual([]);
	});

	it('waits for the user to accept a changed key before uploading', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator);
		h.failures['ada@thelemail.test'] = 'fingerprint_changed';

		await expect(
			orchestrator.ensureRecipientCopies([att], ['ada@thelemail.test'])
		).rejects.toMatchObject({ code: 'tofu' });
		expect(h.encrypted).toEqual([]);
		expect(h.puts).toEqual([]);

		await orchestrator.ensureRecipientCopies([att], ['ada@thelemail.test'], {
			acceptedKeys: new Map([['ada@thelemail.test', 'key-ada-1']])
		});
		expect(h.encrypted).toEqual(['key-ada-1']);
		expect(h.slots).toMatchObject([
			{ role: 'recipient', recipientAccountId: 'acct-ada', keyFingerprint: fingerprintOf('key-ada-1') }
		]);
		expect(att.recipientDescriptors?.get('acct-ada')?.keyFingerprint).toBe(fingerprintOf('key-ada-1'));
		expect(h.puts.length).toBeGreaterThan(0);
		expect(h.puts.every((path) => path.startsWith('/v1/attachments/uploads?objectKey='))).toBe(true);
	});

	it('uploads only the sender copy when a recipient does not verify at attach time', async () => {
		h.failures['ada@thelemail.test'] = 'signature_invalid';
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = attachment();
		await orchestrator.startUpload(att, ['ada@thelemail.test', 'bob@thelemail.test'], 0);

		expect(att.status).toBe('ready');
		expect(h.encrypted).toEqual(['me', 'key-bob-1']);
		expect(h.slots.map((s) => s.recipientAccountId)).toEqual([undefined, 'acct-bob']);
		expect(att.recipientDescriptors?.has('acct-ada')).toBe(false);
	});

	it('re-encrypts a copy made to a key the directory no longer serves', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator, ['ada@thelemail.test', 'bob@thelemail.test']);
		h.keys['ada@thelemail.test'] = 'key-ada-2';

		await orchestrator.ensureRecipientCopies([att], ['ada@thelemail.test', 'bob@thelemail.test']);
		expect(h.encrypted).toEqual(['key-ada-2']);
		expect(att.recipientDescriptors?.get('acct-ada')?.keyFingerprint).toBe(fingerprintOf('key-ada-2'));
		expect(att.recipientDescriptors?.get('acct-bob')?.keyFingerprint).toBe(fingerprintOf('key-bob-1'));
	});

	it('skips addresses without an account', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator);

		await orchestrator.ensureRecipientCopies([att], ['ada@thelemail.test', 'someone@example.org']);
		expect(h.encrypted).toEqual(['key-ada-1']);
		expect([...(att.recipientDescriptors?.keys() ?? [])]).toEqual(['acct-ada']);
	});
});

describe('upload failures', () => {
	function quick(onChange: (a: Attachment) => void = () => {}): UploadOrchestrator {
		const orchestrator = new UploadOrchestrator(onChange, 'acct-me');
		orchestrator.retryDelayMs = 0;
		return orchestrator;
	}

	it('tells a refused file from a dropped connection', () => {
		expect(uploadFailure(new ApiCallError(413, null, 'too large'))).toBe('refused');
		expect(uploadFailure(new ApiCallError(403, null, 'quota'))).toBe('refused');
		expect(uploadFailure(new ApiCallError(429, null, 'slow down'))).toBe('transient');
		expect(uploadFailure(new ApiCallError(502, null, 'bad gateway'))).toBe('transient');
		expect(uploadFailure(new TypeError('Failed to fetch'))).toBe('transient');
	});

	it('retries a dropped upload once on its own with fresh upload slots', async () => {
		h.putErrors = [new TypeError('Failed to fetch')];
		const seen: boolean[] = [];
		const att = attachment();
		await quick((a) => seen.push(!!a.retrying)).startUpload(att, [], 0);

		expect(att.status).toBe('ready');
		expect(att.retrying).toBe(false);
		expect(seen).toContain(true);
		expect(h.slots.filter((s) => s.role === 'sender')).toHaveLength(2);
		expect(att.senderDescriptor?.objectKey).toBe(h.puts[0].split('objectKey=')[1]);
	});

	it('fails the file after the automatic retry also drops', async () => {
		h.putErrors = [new TypeError('Failed to fetch'), new TypeError('Failed to fetch')];
		const att = attachment();
		await quick().startUpload(att, [], 0);

		expect(att).toMatchObject({ status: 'error', failure: 'transient', retrying: false });
		expect(att.senderDescriptor).toBeUndefined();
	});

	it('does not retry a file the server refused', async () => {
		h.putErrors = [new ApiCallError(413, null, 'too large')];
		const att = attachment();
		await quick().startUpload(att, [], 0);

		expect(att).toMatchObject({ status: 'error', failure: 'refused' });
		expect(h.slots.filter((s) => s.role === 'sender')).toHaveLength(1);
	});

	it('uploads a failed file again when the user retries it', async () => {
		h.putErrors = [new TypeError('Failed to fetch'), new TypeError('Failed to fetch')];
		const orchestrator = quick();
		const att = attachment();
		await orchestrator.startUpload(att, [], 0);
		expect(att.status).toBe('error');

		await orchestrator.startUpload(att, [], 0);
		expect(att.status).toBe('ready');
		expect(att.failure).toBeUndefined();
		expect(att.error).toBeUndefined();
	});

	it('stops quietly when the composer closes during the retry pause', async () => {
		h.putErrors = [new TypeError('Failed to fetch')];
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		orchestrator.retryDelayMs = 50;
		const att = attachment();
		const run = orchestrator.startUpload(att, [], 0);
		await vi.waitFor(() => expect(att.retrying).toBe(true));
		orchestrator.cancel();
		await run;

		expect(att.status).toBe('cancelled');
		expect(h.puts).toEqual([]);
	});
});

describe('sender attachment copies', () => {
	it('encrypts the sender copy again when the account key changed since the upload', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator);
		h.self = { armored: 'me-pq', fingerprint: new Uint8Array(32).fill(7) };
		forgetSenderKeys('acct-me');

		await orchestrator.ensureRecipientCopies([att], []);

		expect(h.encrypted).toEqual(['me-pq']);
		expect(h.slots).toEqual([expect.objectContaining({ role: 'sender', keyFingerprint: bytesToB64(new Uint8Array(32).fill(7)) })]);
		expect(att.senderDescriptor?.keyFingerprint).toBe(bytesToB64(new Uint8Array(32).fill(7)));
	});

	it('keeps a sender copy that is already under the current key', async () => {
		const orchestrator = new UploadOrchestrator(() => {}, 'acct-me');
		const att = await uploaded(orchestrator);

		await orchestrator.ensureRecipientCopies([att], []);

		expect(h.encrypted).toEqual([]);
		expect(h.slots).toEqual([]);
	});
});
