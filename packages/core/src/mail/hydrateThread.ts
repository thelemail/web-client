import { getMessageThread } from '$core/api/messages';
import type { MessageDetail } from '$core/api/types';
import {
	authStateFromPreview,
	authSummaryFromPreview,
	bimiDomainFromPreview,
	replyToFromJson,
	trustedReplyTo,
	unsubscribeFromPreview
} from '$core/mail/preview';
import { decryptPreview, DecryptionError } from '$core/mail/decrypt';
import { isOfficialAddress, OFFICIAL_KEYS_ARMORED } from '$core/directory/official';
import { officialFacts } from './officialSender';
import {
	delegatedSignerTrust,
	directoryTrust,
	externalKeyState,
	previousSenderKey,
	type DirectoryTrust
} from '$core/mail/senderVerify';
import { keyIdHex } from '$core/directory/format';
import { beforeRetirement, signedWhileCurrent } from '$core/directory/retired';
import { deriveTrust, type ServerSignature, type TrustFacts } from '$core/mail/trust';
import { b64ToHex } from '$core/keys/encode';
import { renderBody, type RenderResult } from '$core/mail/render';
import type { SignatureVerdict } from '$core/keystore/protocol';
import { renderDetail } from '$core/mail/bodySource';
import { detailFromMirror } from '$core/mail/mirrorDetail';
import { platform } from '$platform';
import type { MirrorMessage } from '$core/platform/types';
import type { MessagePreview } from '$core/mail/preview';
import { senderFields } from '$core/mail/attestedSender';
import { initialChips } from '$core/mail/attachments';
import { folderFromServer, type ThreadEntry, type Message } from '$core/mail/data';
import { sentByFrom } from '$core/mail/sentBy';
import { auth } from '$core/stores/auth.svelte';
import { accountSettings } from '$core/stores/accountSettings.svelte';
import { m } from '$paraglide/messages.js';
import { transitionsComplete } from '$core/directory/transitions';
import { postQuantumSinceMillis } from '$core/directory/statement';
import { requirePostQuantum } from '$core/mail/pqSignature';

export interface HydratedThread {
	entries: ThreadEntry[];
	load: (id: string) => Promise<ThreadEntry | null>;
	rsvpStatus?: Message['rsvpStatus'];
	rsvpEventUid?: string;
	externalMessageId?: string;
	references?: string[];
}

const PREVIEW_CONCURRENCY = 6;
const RENDER_CONCURRENCY = 3;

function limiter(limit: number) {
	let active = 0;
	const waiting: (() => void)[] = [];
	return async <T>(fn: () => Promise<T>): Promise<T> => {
		if (active < limit) active++;
		else await new Promise<void>((resolve) => waiting.push(resolve));
		try {
			return await fn();
		} finally {
			const next = waiting.shift();
			if (next) next();
			else active--;
		}
	};
}

async function mapLimit<T, R>(
	items: T[],
	limit: number,
	fn: (item: T) => Promise<R>
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await fn(items[i]);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return results;
}

interface EntrySource {
	item: MessageDetail;
	preview: MessagePreview;
	cached?: MirrorMessage;
}

async function sourceFor(
	accountId: string,
	item: MessageDetail,
	cached?: MirrorMessage
): Promise<EntrySource | null> {
	try {
		const preview = cached ? previewFromMirror(cached) : await decryptPreview(accountId, item.encryptedPreview);
		return { item, preview, cached };
	} catch (err) {
		console.warn('Thread row hydration failed', err);
		return null;
	}
}

function previewEntry({ item, preview }: EntrySource): ThreadEntry {
	const sender = senderFields(preview.sender, item.attestedSender?.address);
	const me = item.direction === 'sent';
	const toAddresses = preview.recipients.filter((r) => r.kind === 'to').map((r) => r.address);
	return {
		id: item.id,
		from: me ? m.mailbox_sender_you() : sender.from,
		fromAddr: sender.fromAddr,
		bimiDomain: sender.senderMismatch ? undefined : bimiDomainFromPreview(preview),
		senderMismatch: sender.senderMismatch,
		unsubscribe: me ? undefined : unsubscribeFromPreview(preview),
		to: toAddresses.length ? toAddresses.join(', ') : (preview.recipients[0]?.address ?? ''),
		recipients: preview.recipients,
		replyTo: trustedReplyTo(preview, item, sender.senderMismatch),
		deliveredTo: typeof preview.delivered_to === 'string' ? preview.delivered_to : undefined,
		init: sender.init,
		bg: me ? 'var(--pine-100)' : sender.bg,
		fg: me ? 'var(--pine-700)' : sender.fg,
		epoch: new Date(item.storedAt).getTime(),
		me,
		unread: !item.read,
		body: [preview.snippet || '(empty)'],
		attachments: initialChips(item.attachments ?? []),
		externalMessageId: item.externalMessageId ?? undefined,
		inReplyTo: item.inReplyTo ?? undefined,
		sentBy: sentByFrom(item),
		labels: item.labelIds ?? [],
		folder: folderFromServer(item.mailboxState, item.direction, item.folderId)
	};
}

function previousSignerFingerprint(
	signature: SignatureVerdict | undefined,
	directory: DirectoryTrust | null
): string | null {
	if (signature?.state !== 'unknown_key' || !directory?.ok || !directory.statement) return null;
	const issuerFp = signature.issuerFingerprintHex?.toLowerCase();
	const issuerId = signature.issuerKeyIdHex?.toLowerCase();
	const match = directory.statement.keyTransitions.find((t) =>
		issuerFp ? t.previousKeyFingerprint === issuerFp : !!issuerId && keyIdHex(t.previousKeyFingerprint) === issuerId
	);
	if (match) return match.previousKeyFingerprint;
	return issuerFp && !transitionsComplete(directory.statement) ? issuerFp : null;
}

function senderVerificationKeys(directory: DirectoryTrust | null | undefined): string[] | undefined {
	if (!directory?.publicKeyArmored) return undefined;
	return directory.pqPublicKeyArmored ? [directory.publicKeyArmored, directory.pqPublicKeyArmored] : [directory.publicKeyArmored];
}

async function verifyWithPreviousKey(
	accountId: string,
	item: MessageDetail,
	senderAddress: string,
	directory: DirectoryTrust,
	fingerprint: string,
	stripTracking: boolean
): Promise<SignatureVerdict | null> {
	const previous = await previousSenderKey(accountId, senderAddress, fingerprint).catch(() => null);
	if (!previous || !directory.publicKeyArmored) return null;
	const rendered = await renderDetail(accountId, item, {
		stripTracking,
		verificationKeysArmored: [...(senderVerificationKeys(directory) ?? []), previous.publicKeyArmored]
	}).catch(() => null);
	const sig = rendered?.signature;
	if (!sig || sig.keyFingerprintHex?.toLowerCase() !== previous.fingerprintHex) return null;
	if (sig.state !== 'valid') return sig;
	if (!beforeRetirement(sig.signedAtMillis, previous.retiredAtMillis)) {
		return { state: 'invalid', keyFingerprintHex: sig.keyFingerprintHex, signedAtMillis: sig.signedAtMillis };
	}
	if (!signedWhileCurrent(Date.parse(item.storedAt), sig.signedAtMillis, previous.retiredAtMillis)) return null;
	return { ...sig, previousKeyRetiredAtMillis: previous.retiredAtMillis };
}

async function fullEntry(
	accountId: string,
	source: EntrySource,
	stripTracking: boolean
): Promise<ThreadEntry | null> {
	const { item, preview, cached } = source;
	try {
		const base = previewEntry(source);
		const me = base.me === true;

		const senderAddress = preview.sender.address;
		const claimsOfficial = isOfficialAddress(senderAddress);
		const directory =
			item.source === 'internal' && !me && senderAddress
				? await directoryTrust(accountId, senderAddress).catch(() => null)
				: null;

		let bodyLines: string[] = [preview.snippet || '(empty)'];
		let render: RenderResult | null = null;
		let signature: SignatureVerdict | undefined;
		let signedMime: string | undefined;
		try {
			const rendered = await renderDetail(
				accountId,
				item,
				{
					stripTracking,
					verificationKeysArmored: claimsOfficial ? [...OFFICIAL_KEYS_ARMORED] : senderVerificationKeys(directory)
				},
				cached?.mime ?? undefined
			);
			render = rendered.render;
			signature = rendered.signature;
			signedMime = rendered.mime;
			const previousFp = claimsOfficial ? null : previousSignerFingerprint(signature, directory);
			if (previousFp && directory) {
				signature =
					(await verifyWithPreviousKey(
						accountId,
						item,
						senderAddress,
						directory,
						previousFp,
						stripTracking
					)) ?? signature;
			}
			if (!claimsOfficial && directory?.ok && directory.statement) {
				signature = requirePostQuantum(
					signature,
					postQuantumSinceMillis(directory.statement),
					item.storedAt ? Date.parse(item.storedAt) : undefined
				);
			}
		} catch (err) {
			if (!(err instanceof DecryptionError)) throw err;
			bodyLines = ['(Could not decrypt this message.)'];
		}

		let srcDoc: string;
		let quotedSrcDoc: string | undefined;
		let forwarded: boolean | undefined;
		if (render) {
			srcDoc = render.srcDoc;
			quotedSrcDoc = render.quoted?.srcDoc;
			forwarded = render.forwarded;
		} else {
			srcDoc = (await renderBody({ text: bodyLines.join('\n\n') })).srcDoc;
		}

		const e2e = item.source === 'internal' || item.encrypted === true;
		const externalKey =
			item.source !== 'internal' && !me && e2e && senderAddress
				? await externalKeyState(senderAddress).catch(() => null)
				: null;

		const delegatedSigner =
			!me && item.signerDelegationId && item.signatureStatus === 'verified' && senderAddress
				? await delegatedSignerTrust(senderAddress, item.signerDelegationId).catch(() => null)
				: null;

		const serverSignature: ServerSignature | undefined =
			item.source !== 'internal' &&
			!e2e &&
			!item.signerDelegationId &&
			item.signatureStatus &&
			item.signatureStatus !== 'encrypted'
				? {
						status: item.signatureStatus,
						keyFingerprintHex: item.signerKeyFingerprint
							? b64ToHex(item.signerKeyFingerprint)
							: undefined
					}
				: undefined;

		const facts: TrustFacts = {
			channel: item.source,
			senderAddress,
			e2e,
			signature,
			directory,
			externalKey,
			domainAuth: authSummaryFromPreview(preview),
			domainAuthState: authStateFromPreview(preview),
			official: officialFacts({ senderAddress, channel: item.source, signature, signedMime }),
			delegatedSigner,
			serverSignature,
			attestedSender: item.attestedSender?.address,
			nowMillis: Date.now()
		};
		const trust = me ? undefined : { ...deriveTrust(facts), facts };

		return {
			...base,
			trust,
			body: bodyLines,
			srcDoc,
			quotedSrcDoc,
			forwarded,
			loaded: true
		};
	} catch (err) {
		console.warn('Thread row hydration failed', err);
		return null;
	}
}

function previewFromMirror(m: MirrorMessage): MessagePreview {
	let recipients: MessagePreview['recipients'] = [];
	try {
		const parsed = JSON.parse(m.recipientsJson) as string[];
		recipients = parsed.map((address) => ({ display: '', address, kind: 'to' as const }));
	} catch {
		recipients = [];
	}
	return {
		v: 1,
		subject: m.subject,
		sender: { display: m.senderDisplay, address: m.senderAddress },
		recipients,
		snippet: m.snippet,
		display_date: m.displayDate,
		delivered_to: m.deliveredTo || undefined,
		reply_to: replyToFromJson(m.replyToJson)
	} as MessagePreview;
}

interface ThreadSource {
	threadRootId?: string;
	items: MessageDetail[];
	cached?: Map<string, MirrorMessage>;
}

async function loadThread(accountId: string, messageId: string): Promise<ThreadSource | null> {
	try {
		return await getMessageThread(messageId);
	} catch (err) {
		const mirror = platform.mirror;
		if (!mirror) throw err;
		const cached = await mirror.thread(accountId, messageId).catch(() => []);
		if (cached.length === 0) throw err;
		return {
			items: cached.map(detailFromMirror),
			cached: new Map(cached.map((m) => [m.id, m]))
		};
	}
}

export async function hydrateThread(messageId: string): Promise<HydratedThread | null> {
	const accountId = auth.accountId;
	if (!accountId) return null;
	const resp = await loadThread(accountId, messageId);
	if (!resp || !resp.items || resp.items.length === 0) return null;

	const seed = resp.items.find((it) => it.id === messageId) ?? resp.items[resp.items.length - 1];
	const stripTracking = accountSettings.privacy.stripTrackingParams;

	const sources = (
		await mapLimit(resp.items, PREVIEW_CONCURRENCY, (item) =>
			sourceFor(accountId, item, resp.cached?.get(item.id))
		)
	).filter((s): s is EntrySource => s !== null);
	const byId = new Map(sources.map((s) => [s.item.id, s]));
	const run = limiter(RENDER_CONCURRENCY);
	const loads = new Map<string, Promise<ThreadEntry | null>>();
	const load = (id: string): Promise<ThreadEntry | null> => {
		const existing = loads.get(id);
		if (existing) return existing;
		const source = byId.get(id);
		const next = source ? run(() => fullEntry(accountId, source, stripTracking)) : Promise.resolve(null);
		loads.set(id, next);
		void next.then((entry) => {
			if (!entry && loads.get(id) === next) loads.delete(id);
		});
		return next;
	};

	return {
		entries: sources.map(previewEntry),
		load,
		rsvpStatus: seed.rsvpStatus ?? undefined,
		rsvpEventUid: seed.rsvpEventUid ?? undefined,
		externalMessageId: seed.externalMessageId ?? undefined,
		references: seed.references ?? undefined
	};
}
