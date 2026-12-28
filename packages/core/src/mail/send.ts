import { cryptoPolicyMessage, isProfileStopped } from '$core/policy/messages';
import { auth } from '$core/stores/auth.svelte';
import { keystore } from '$core/keystore/keystore-client';
import { accountKeys } from '$core/stores/accountKeys.svelte';
import { sendInternal } from '$core/api/messages';
import { lookupDirectory } from '$core/directory/lookup';
import { ApiCallError, type ErrorCode, type ExternalKeyTrust } from '$core/api/types';
import { b64ToHex, bytesToB64, hexToBytes } from '$core/keys/encode';
import { storageKey } from '$core/keys/storageKey';
import { cachedSenderKeys, forgetSenderKeys, type KeyMaterial } from './senderKeyCache';
import type {
	AttachmentDescriptor,
	ForwardCopy,
	InternalSendRequest,
	InternalSendResponse,
	ReadDelegate,
	SendEnvelope
} from '$core/api/types';
import type { Attachment as ComposeAttachment } from './attachmentUpload';
import { DirectoryVerificationError, LOG_UNREACHABLE_CODES } from '$core/directory/errors';
import type { DirectoryVerificationCode } from '$core/directory/verify';
import { formatDay, formatFingerprintHex, formatVerifiedAt } from '$core/directory/format';
import type { MessagePreview, MessagePreviewRecipient } from './preview';
import type { ReplyParty } from './replyRecipients';
import { packBodyForSend } from './signaturePack';
import { snippetSource } from './quote';
import {
	buildMIME,
	composeMimeBytes,
	messageIdDomain,
	readMimeAttachments,
	type BuildMIMEArgs
} from './mime';
import { canonicalRecipient } from './recipientAddress';
import { m } from '$paraglide/messages.js';
import { isClientUpdateRequired } from '$core/stores/clientUpdate.svelte';

export interface ComposeInput {
	to: ReplyParty[];
	cc?: ReplyParty[];
	bcc?: ReplyParty[];
	replyTo?: ReplyParty;
	subject: string;
	body: string;
	bodyHtml?: string;
	inReplyToMessageId?: string;
	inReplyToHeader?: string;
	references?: string[];
	calendar?: { method: 'REQUEST' | 'REPLY' | 'CANCEL'; ics: string };
	attachments?: ComposeAttachment[];
	fromEmail?: string;
	fromName?: string;
	fromAliasId?: string;
	scheduledAt?: string;
}

export type SendErrorCode =
	| 'locked'
	| 'no_account'
	| 'recipient_unknown'
	| 'recipient_key_invalid'
	| 'directory_verification_failed'
	| 'tofu'
	| 'external_key_change'
	| 'encryption_downgrade'
	| 'encryption_unsupported'
	| 'encrypt'
	| 'rate_limited'
	| 'alias_key_stale'
	| 'account_key_stale'
	| 'crypto_generation_stale'
	| 'account_key_unverified'
	| 'account_key_unchecked'
	| 'schedule_unsupported'
	| 'malware_blocked'
	| 'update_required'
	| 'sending_paused'
	| 'profile_stopped'
	| 'rejected'
	| 'server_error'
	| 'network'
	| 'unknown';

export type SendErrorPayload =
	| {
			kind: 'tofu';
			address: string;
			previousFingerprint: string | null;
			previousLastSeen: string | null;
			currentFingerprint: string;
			currentFingerprintHex: string;
			shared: boolean;
	  }
	| {
			kind: 'external-key-change';
			address: string;
			previousFingerprint: string | null;
			previousFirstSeen: string | null;
			currentFingerprint: string;
			currentFingerprintB64: string;
	  }
	| {
			kind: 'directory';
			address: string;
			requestedAddress: string;
			statementAddress?: string;
			signedKeyFingerprint?: string;
			servedKeyFingerprint?: string;
			expectedSignerFingerprint?: string;
			actualSignerFingerprint?: string;
			previousFingerprint?: string;
			currentFingerprint?: string;
			keyAlgorithm?: string;
			servedKeyAlgorithm?: string;
			statementField?: string;
			seenVersion?: number;
			servedVersion?: number;
	  }
	| {
			kind: 'rate_limited';
			retryAfterSeconds: number;
	  }
	| {
			kind: 'encryption_downgrade';
			address: string;
	  }
	| {
			kind: 'encryption_unsupported';
			address: string;
	  };

export class SendError extends Error {
	code: SendErrorCode;
	inner?: DirectoryVerificationCode;
	payload?: SendErrorPayload;
	constructor(
		code: SendErrorCode,
		message?: string,
		inner?: DirectoryVerificationCode,
		payload?: SendErrorPayload
	) {
		super(message ?? code);
		this.code = code;
		this.inner = inner;
		this.payload = payload;
		this.name = 'SendError';
	}
}

export function rateLimitedSendError(e: ApiCallError): SendError {
	const retryAfterSeconds = e.envelope?.error?.retryAfterSeconds ?? 0;
	const message =
		e.envelope?.error?.message ?? m.send_error_rate_limited();
	return new SendError('rate_limited', message, undefined, { kind: 'rate_limited', retryAfterSeconds });
}

const SENDER_REFUSALS: Partial<Record<ErrorCode, () => string>> = {
	sender_address_suspended: () => m.send_error_sender_suspended(),
	sending_not_verified: () => m.send_error_sending_not_verified(),
	domain_paused: () => m.send_error_domain_paused(),
	payload_too_large: () => m.send_error_message_too_large(),
	invalid_message: () => m.send_error_message_refused(),
	intent_not_found: () => m.send_error_upload_expired()
};

export function sendErrorFromApi(e: unknown, fallback: string): SendError {
	if (e instanceof SendError) return e;
	const refused = cryptoPolicyMessage(e);
	if (refused) return new SendError(isProfileStopped(e) ? 'profile_stopped' : 'sending_paused', refused);
	if (e instanceof ApiCallError) {
		if (isClientUpdateRequired(e)) {
			return new SendError('update_required', m.send_error_update_required());
		}
		if (e.envelope?.error?.code === 'shared_alias_key_stale') {
			return new SendError('alias_key_stale', m.send_error_alias_key_changed());
		}
		if (e.envelope?.error?.code === 'account_key_stale') {
			return new SendError('account_key_stale', m.send_error_account_key_changed());
		}
		if (e.envelope?.error?.code === 'crypto_generation_stale') {
			return new SendError('crypto_generation_stale', m.send_error_key_generation_changed());
		}
		const refusal = e.envelope?.error?.code ? SENDER_REFUSALS[e.envelope.error.code] : undefined;
		if (refusal) return new SendError('rejected', refusal());
		const message = e.envelope?.error?.message ?? m.send_error_http({ reason: fallback, status: e.status });
		if (e.status === 429) return rateLimitedSendError(e);
		if (e.envelope?.error?.code === 'scanner_unavailable') {
			return new SendError('server_error', m.send_error_scanner_unavailable(), undefined, {
				kind: 'rate_limited',
				retryAfterSeconds: e.envelope.error.retryAfterSeconds ?? 0
			});
		}
		if (e.status === 401) return new SendError('locked', message);
		if (e.envelope?.error?.code === 'content_rejected') {
			return new SendError('malware_blocked', message);
		}
		if (e.status >= 500) return new SendError('server_error', message);
		if (e.status >= 400) return new SendError('rejected', message);
		return new SendError('unknown', message);
	}
	if (isNetworkFailure(e)) return new SendError('network', e instanceof Error ? e.message : fallback);
	return new SendError('encrypt', e instanceof Error ? e.message : fallback);
}

function isNetworkFailure(e: unknown): boolean {
	if (e instanceof TypeError) return true;
	return e instanceof DOMException && (e.name === 'NetworkError' || e.name === 'AbortError' || e.name === 'TimeoutError');
}

if (typeof window !== 'undefined') {
	keystore.subscribe((msg) => {
		if (msg.type === 'clearedAll') {
			cachedSenderKeys.clear();
			return;
		}
		if (
			msg.type === 'locked' ||
			msg.type === 'cleared' ||
			msg.type === 'persistentDisabled' ||
			msg.type === 'aliasKeysChanged' ||
			msg.type === 'accountKeysChanged' ||
			msg.type === 'vaultChanged'
		) {
			forgetSenderKeys(msg.accountId);
		}
	});
}

export async function senderKey(accountId: string, aliasId?: string): Promise<KeyMaterial> {
	const block = await accountKeys.confirm(accountId);
	if (block === 'unverified') {
		throw new SendError('account_key_unverified', m.send_error_account_key_unverified());
	}
	if (block) throw new SendError('account_key_unchecked', m.send_error_account_key_unchecked());
	const cacheKey = `${accountId}:${aliasId ?? ''}`;
	const existing = cachedSenderKeys.get(cacheKey);
	if (existing) return existing;
	const r = aliasId ? await keystore.getPublicKey({ accountId, aliasId }) : await storageKey(accountId);
	if (!r.ok) {
		throw new SendError(
			'locked',
			aliasId
				? m.send_error_alias_key_changed()
				: m.send_error_vault_locked()
		);
	}
	const km: KeyMaterial = {
		publicKeyArmored: r.publicKeyArmored,
		fingerprintB64: bytesToB64(r.fingerprint)
	};
	cachedSenderKeys.set(cacheKey, km);
	return km;
}

export type { KeyMaterial };

async function fingerprintFromArmored(armoredPublicKey: string): Promise<string> {
	try {
		const { readKey } = await import('openpgp');
		const k = await readKey({ armoredKey: armoredPublicKey });
		const fp = k.getFingerprint();
		const bytes = typeof fp === 'string' ? hexToBytes(fp) : new Uint8Array(fp as ArrayLike<number>);
		return bytesToB64(bytes);
	} catch (e) {
		throw new SendError(
			'recipient_key_invalid',
			e instanceof Error ? e.message : 'invalid recipient key'
		);
	}
}

function normaliseEmail(s: string): string {
	return s.trim().toLowerCase();
}

export type AcceptedKeys = ReadonlyMap<string, string>;

export type ApprovedMode = 'internal' | 'encrypted' | 'cleartext';

export type ApprovedModes = ReadonlyMap<string, ApprovedMode>;

export function encryptionDowngradeError(address: string): SendError {
	return new SendError(
		'encryption_downgrade',
		m.send_error_encryption_downgrade({ address }),
		undefined,
		{ kind: 'encryption_downgrade', address }
	);
}

export function encryptionUnsupportedError(address: string): SendError {
	return new SendError(
		'encryption_unsupported',
		m.send_error_encryption_unsupported({ address }),
		undefined,
		{ kind: 'encryption_unsupported', address }
	);
}

export interface ResolveOptions {
	acceptedKeys?: AcceptedKeys;
}

function directoryPayload(
	e: DirectoryVerificationError,
	requestedAddress: string,
	signerFingerprintHex: string
): SendErrorPayload {
	const d = e.details;
	const fmt = (hex?: string) => (hex ? formatFingerprintHex(hex) : undefined);
	return {
		kind: 'directory',
		address: requestedAddress,
		requestedAddress,
		statementAddress: d.statementAddress,
		signedKeyFingerprint: fmt(d.signedKeyFingerprint),
		servedKeyFingerprint: fmt(d.servedKeyFingerprint),
		expectedSignerFingerprint: fmt(
			d.expectedSignerFingerprint ?? signerFingerprintHex
		),
		actualSignerFingerprint: fmt(d.actualSignerFingerprint),
		previousFingerprint: fmt(d.previousFingerprint),
		currentFingerprint: fmt(d.currentFingerprint),
		keyAlgorithm: d.keyAlgorithm,
		servedKeyAlgorithm: d.servedKeyAlgorithm,
		statementField: d.statementField,
		seenVersion: d.previousVersion,
		servedVersion: d.currentVersion
	};
}

export function externalKeyChangePayload(address: string, trust: ExternalKeyTrust): SendErrorPayload {
	const firstSeen = trust.previousFirstSeenAt ? Date.parse(trust.previousFirstSeenAt) : NaN;
	return {
		kind: 'external-key-change',
		address,
		previousFingerprint: trust.previousFingerprint
			? formatFingerprintHex(b64ToHex(trust.previousFingerprint))
			: null,
		previousFirstSeen: Number.isNaN(firstSeen) ? null : formatDay(firstSeen),
		currentFingerprint: formatFingerprintHex(b64ToHex(trust.fingerprint)),
		currentFingerprintB64: trust.fingerprint
	};
}

export function unverifiedRecipientPayload(requestedAddress: string, signerFingerprintHex: string): SendErrorPayload {
	return {
		kind: 'directory',
		address: requestedAddress,
		requestedAddress,
		expectedSignerFingerprint: formatFingerprintHex(signerFingerprintHex)
	};
}

function tofuPayload(e: DirectoryVerificationError, address: string, shared: boolean): SendErrorPayload {
	const d = e.details;
	const current = d.currentFingerprint ?? '';
	return {
		kind: 'tofu',
		address,
		previousFingerprint: d.previousFingerprint ? formatFingerprintHex(d.previousFingerprint) : null,
		previousLastSeen:
			typeof d.previousVerifiedAtMillis === 'number' && typeof d.previousVersion === 'number'
				? formatVerifiedAt(d.previousVerifiedAtMillis, d.previousVersion)
				: null,
		currentFingerprint: formatFingerprintHex(current),
		currentFingerprintHex: current,
		shared
	};
}

interface VerifiedReadDelegate {
	id: string;
	publicKeyArmored: string;
}

const SEND_LOG_AGE_MS = 30_000;

export interface ResolvedRecipient {
	accountId: string;
	key: KeyMaterial;
	fullName: string;
	readDelegates: VerifiedReadDelegate[];
}

async function verifiedReadDelegates(
	delegates: ReadDelegate[] | undefined,
	address: string
): Promise<VerifiedReadDelegate[]> {
	const out: VerifiedReadDelegate[] = [];
	if (!delegates?.length) return out;
	const { verifyReadDelegate } = await import('$core/directory/read-delegation');
	for (const d of delegates) {
		try {
			await verifyReadDelegate(d, address);
			out.push({ id: d.id, publicKeyArmored: d.publicKeyArmored });
		} catch (e) {
			console.warn('send: read delegate did not verify', d.id, e);
		}
	}
	return out;
}

export async function resolveRecipient(
	emailAddress: string,
	opts: ResolveOptions = {}
): Promise<ResolvedRecipient> {
	const normalised = canonicalRecipient(emailAddress);
	let lookup;
	try {
		lookup = await lookupDirectory(normalised);
	} catch (e) {
		if (e instanceof ApiCallError && e.status === 404) {
			throw new SendError('recipient_unknown', m.send_error_no_account_at({ address: emailAddress }));
		}
		throw sendErrorFromApi(e, m.send_error_recipient_lookup_failed());
	}

	const [{ verifyDirectoryLookup }, { directorySignerFingerprint }, { syncLog }] = await Promise.all([
		import('$core/directory/verify'),
		import('$core/directory/signers'),
		import('$core/directory/tlog/background-sync')
	]);
	const signer = directorySignerFingerprint();
	await syncLog(SEND_LOG_AGE_MS);
	let verified;
	try {
		verified = await verifyDirectoryLookup(lookup, normalised, {
			acceptFingerprint: opts.acceptedKeys?.get(normalised)
		});
	} catch (e) {
		if (e instanceof DirectoryVerificationError) {
			if (e.code === 'fingerprint_changed') {
				throw new SendError(
					'tofu',
					m.send_error_recipient_key_changed(),
					e.code,
					tofuPayload(e, normalised, lookup.shared === true)
				);
			}
			if (LOG_UNREACHABLE_CODES.has(e.code)) {
				throw new SendError(
					'server_error',
					e.code === 'tlog_clock_behind'
						? m.send_error_clock_behind()
						: m.send_error_newest_key_unconfirmed({ address: emailAddress }),
					e.code
				);
			}
			throw new SendError(
				'directory_verification_failed',
				e.code === 'tlog_pending'
					? m.send_error_recipient_key_pending({ address: emailAddress })
					: m.send_error_directory_failed({ address: emailAddress, code: e.code }),
				e.code,
				directoryPayload(e, normalised, signer)
			);
		}
		throw new SendError(
			'directory_verification_failed',
			e instanceof Error ? e.message : 'verify',
			undefined,
			unverifiedRecipientPayload(normalised, signer)
		);
	}

	const recipientKey = verified.pqPublicKeyArmored ?? lookup.publicKeyArmored;
	const fingerprintB64 = await fingerprintFromArmored(recipientKey);
	return {
		accountId: verified.statement.accountId,
		fullName: lookup.fullName,
		key: { publicKeyArmored: recipientKey, fingerprintB64 },
		readDelegates: await verifiedReadDelegates(lookup.readDelegates, normalised)
	};
}

export async function sha256B64(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
	return bytesToB64(new Uint8Array(digest));
}

export async function encryptTo(
	accountId: string,
	plaintext: Uint8Array,
	recipientArmored: string
): Promise<Uint8Array> {
	const r = await keystore.encrypt({
		accountId,
		recipientPublicKeyArmored: recipientArmored,
		plaintext
	});
	if (!r.ok) {
		throw new SendError(r.code === 'locked' ? 'locked' : 'encrypt', `keystore.encrypt: ${r.code}`);
	}
	return r.ciphertext;
}

export async function buildEnvelope(
	accountId: string,
	previewBytes: Uint8Array,
	bodyBytes: Uint8Array,
	key: KeyMaterial,
	attachments: AttachmentDescriptor[] = []
): Promise<SendEnvelope> {
	const [previewCipher, bodyCipher] = await Promise.all([
		encryptTo(accountId, previewBytes, key.publicKeyArmored),
		encryptTo(accountId, bodyBytes, key.publicKeyArmored)
	]);
	const bodySha = await sha256B64(bodyCipher);
	return {
		encryptedPreview: bytesToB64(previewCipher),
		previewKeyFingerprint: key.fingerprintB64,
		encryptedBody: bytesToB64(bodyCipher),
		bodyKeyFingerprint: key.fingerprintB64,
		bodySha256: bodySha,
		bodySizeBytes: bodyCipher.length,
		attachments
	};
}

export function buildPreview(
	input: ComposeInput,
	includeBcc: boolean,
	now: Date
): MessagePreview {
	const fromAddress = input.fromEmail ?? '';
	const fromName = input.fromName ?? fromAddress;
	const recipients: MessagePreviewRecipient[] = [];
	for (const p of input.to) recipients.push({ display: p.display, address: p.address, kind: 'to' });
	for (const p of input.cc ?? []) {
		recipients.push({ display: p.display, address: p.address, kind: 'cc' });
	}
	if (includeBcc) {
		for (const p of input.bcc ?? []) {
			recipients.push({ display: p.display, address: p.address, kind: 'bcc' });
		}
	}
	return {
		v: 1,
		subject: input.subject,
		sender: { display: fromName, address: fromAddress },
		recipients,
		snippet: snippetSource(input.body).slice(0, 280),
		display_date: now.toISOString(),
		flags: input.calendar ? { calendar: input.calendar.method } : {}
	};
}

export interface InternalSendOptions {
	acceptedKeys?: AcceptedKeys;
	deliverOnly?: ReadonlySet<string>;
}

export function releaseDate(scheduledAt?: string): Date {
	if (!scheduledAt) return new Date();
	const d = new Date(scheduledAt);
	if (Number.isNaN(d.getTime())) {
		throw new SendError('rejected', m.send_error_bad_send_time());
	}
	return d;
}

export async function sendInternalMessage(
	input: ComposeInput,
	opts: InternalSendOptions = {}
): Promise<InternalSendResponse> {
	if (!auth.accountId) {
		throw new SendError('no_account', m.send_error_not_signed_in());
	}
	const accountId = auth.accountId;
	const fromAddress = input.fromEmail ?? auth.email ?? 'me@thelemail.local';
	const fromName = input.fromName ?? auth.fullName ?? fromAddress;

	const sender = await senderKey(accountId, input.fromAliasId);

	const allParties = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])];
	const deliverable = opts.deliverOnly
		? allParties.filter((p) => opts.deliverOnly!.has(normaliseEmail(p.address)))
		: allParties;
	if (deliverable.length === 0) {
		throw new SendError('no_account', m.send_error_no_recipients());
	}

	const resolutions = new Map<string, ResolvedRecipient>();
	const deliveredTo = new Map<string, string>();
	for (const p of deliverable) {
		const addr = canonicalRecipient(p.address);
		let r = resolutions.get(addr);
		if (!r) {
			r = await resolveRecipient(p.address, { acceptedKeys: opts.acceptedKeys });
			resolutions.set(addr, r);
		}
		const typed = normaliseEmail(p.address);
		if (typed !== addr && !deliveredTo.has(r.accountId)) deliveredTo.set(r.accountId, typed);
	}
	const keyByAccount = new Map<string, KeyMaterial>();
	const addressByAccount = new Map<string, string>();
	for (const [addr, r] of resolutions) {
		if (!keyByAccount.has(r.accountId)) keyByAccount.set(r.accountId, r.key);
		if (!addressByAccount.has(r.accountId)) addressByAccount.set(r.accountId, addr);
	}

	const enrich = (p: ReplyParty): ReplyParty => {
		const r = resolutions.get(canonicalRecipient(p.address));
		return r && r.fullName ? { display: r.fullName, address: p.address } : p;
	};
	const to = input.to.map(enrich);
	const cc = input.cc && input.cc.length ? input.cc.map(enrich) : undefined;
	const bcc = input.bcc && input.bcc.length ? input.bcc.map(enrich) : undefined;

	const now = releaseDate(input.scheduledAt);
	const messageUuid = crypto.randomUUID();
	const domain = messageIdDomain(fromAddress);
	const externalMessageId = `<${messageUuid}@${domain}>`;
	const packed = await packBodyForSend(input.bodyHtml);
	const mimeArgs: BuildMIMEArgs = {
		fromName,
		fromAddress,
		to,
		cc,
		bcc,
		replyTo: input.replyTo,
		subject: input.subject,
		body: input.body,
		bodyHtml: packed.bodyHtml,
		date: now,
		messageId: messageUuid,
		messageIdDomain: domain,
		inReplyTo: input.inReplyToHeader,
		references: input.references,
		calendar: input.calendar,
		relatedParts: packed.relatedParts
	};
	const enriched: ComposeInput = { ...input, to, cc, bcc, fromEmail: fromAddress, fromName };

	const encode = (p: MessagePreview) => new TextEncoder().encode(JSON.stringify(p));
	const senderMime = buildMIME(mimeArgs);
	const senderPreview = encode(buildPreview(enriched, true, now));
	const hasBcc = !!bcc;
	const recipientMime = hasBcc ? buildMIME({ ...mimeArgs, bcc: undefined }) : senderMime;
	const recipientBasePreview = buildPreview(enriched, false, now);
	const recipientPreview = hasBcc ? encode(recipientBasePreview) : senderPreview;
	const previewFor = (id: string): Uint8Array => {
		const tagged = deliveredTo.get(id);
		return tagged ? encode({ ...recipientBasePreview, delivered_to: tagged }) : recipientPreview;
	};

	const senderAtts: AttachmentDescriptor[] = [];
	const attsByAccount = new Map<string, AttachmentDescriptor[]>();
	if (input.attachments) {
		for (let i = 0; i < input.attachments.length; i++) {
			const a = input.attachments[i];
			if (!a.senderDescriptor) {
				throw new SendError('encrypt', m.send_error_attachments_uploading());
			}
			senderAtts.push({ ...a.senderDescriptor, ordinal: i });
		}
		for (const acct of keyByAccount.keys()) {
			const list: AttachmentDescriptor[] = [];
			for (let i = 0; i < input.attachments.length; i++) {
				const rec = input.attachments[i].recipientDescriptors?.get(acct);
				if (!rec || rec.keyFingerprint !== keyByAccount.get(acct)!.fingerprintB64) {
					throw new SendError('encrypt', m.send_error_attachments_uploading_recipient());
				}
				list.push({ ...rec, ordinal: i });
			}
			attsByAccount.set(acct, list);
		}
	}

	const accountIds = [...keyByAccount.keys()];
	const [sentEnv, ...recipientEnvs] = await Promise.all([
		buildEnvelope(accountId, senderPreview, senderMime, sender, senderAtts),
		...accountIds.map((id) =>
			buildEnvelope(
				accountId,
				previewFor(id),
				recipientMime,
				keyByAccount.get(id)!,
				attsByAccount.get(id) ?? []
			)
		)
	]);

	const forwardCopies = await buildForwardCopies(
		accountId,
		input,
		resolutions.values(),
		() => composeMimeBytes({ ...mimeArgs, bcc: undefined, attachments: readMimeAttachments(input.attachments ?? []) })
	);

	const req: InternalSendRequest = {
		idempotencyKey: crypto.randomUUID(),
		schemaVersion: 1,
		source: 'internal',
		sent: sentEnv,
		recipients: accountIds.map((id, i) => ({
			accountId: id,
			envelope: recipientEnvs[i],
			address: addressByAccount.get(id)
		})),
		externalMessageId,
		inReplyToMessageId: input.inReplyToMessageId,
		inReplyToHeader: input.inReplyToHeader,
		references: input.references && input.references.length ? input.references : undefined,
		scheduledAt: input.scheduledAt,
		forwardCopies: forwardCopies.length ? forwardCopies : undefined,
		forwardReplyTo: forwardCopies.length ? (input.fromEmail ?? auth.email ?? undefined) : undefined,
		from: input.fromEmail ?? auth.email ?? undefined
	};

	try {
		return await sendInternal(req);
	} catch (err) {
		throw sendErrorFromApi(err, m.send_error_sending_failed());
	}
}

async function buildForwardCopies(
	accountId: string,
	input: ComposeInput,
	resolved: Iterable<ResolvedRecipient>,
	message: () => Promise<Uint8Array>
): Promise<ForwardCopy[]> {
	const targets = new Map<string, { recipientAccountId: string; publicKeyArmored: string }>();
	for (const r of resolved) {
		for (const d of r.readDelegates) {
			if (!targets.has(d.id)) {
				targets.set(d.id, { recipientAccountId: r.accountId, publicKeyArmored: d.publicKeyArmored });
			}
		}
	}
	if (targets.size === 0) return [];
	const plaintext = await message();
	const copies: ForwardCopy[] = [];
	for (const [readDelegationId, target] of targets) {
		const r = await keystore.encryptToKeys({
			accountId,
			scope: 'storage',
			recipientPublicKeysArmored: [target.publicKeyArmored],
			plaintext,
			aliasId: input.fromAliasId
		});
		if (!r.ok) {
			throw new SendError(r.code === 'locked' ? 'locked' : 'encrypt', `keystore.encryptToKeys: ${r.code}`);
		}
		copies.push({ readDelegationId, recipientAccountId: target.recipientAccountId, encryptedMessage: r.armored });
	}
	return copies;
}
