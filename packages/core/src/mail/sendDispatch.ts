import { maySend } from '$core/policy/gate';
import { cryptoPolicyMessage } from '$core/policy/messages';
import {
	sendInternalMessage,
	SendError,
	sendErrorFromApi,
	encryptionDowngradeError,
	type AcceptedKeys,
	type ApprovedModes,
	type ComposeInput
} from './send';
import { resolveExternalKeys, sendExternalMessage } from './sendExternal';
import type { ReplyParty } from './replyRecipients';
import type { Attachment as ComposeAttachment } from './attachmentUpload';
import { lookupAccount } from '$core/api/accounts';
import { ApiCallError } from '$core/api/types';
import { canonicalRecipient, isPlatformAddress } from './recipientAddress';
import { getSeen } from '$core/directory/seen-idb';
import { auth } from '$core/stores/auth.svelte';
import { accountKeys } from '$core/stores/accountKeys.svelte';
import { refreshOwnKeys } from '$core/keys/generationStale';
import { aliasKeys } from '$core/stores/aliasKeys.svelte';
import { m } from '$paraglide/messages.js';

const CLASSIFY_TTL_MS = 2 * 60 * 1000;

export function mixedScheduleMessage(): string {
	return m.send_error_mixed_schedule();
}

const classifyCache = new Map<string, { cls: 'internal' | 'external'; at: number }>();

export async function classifyAddress(address: string): Promise<'internal' | 'external'> {
	const email = address.trim().toLowerCase();
	const hit = classifyCache.get(email);
	if (hit && Date.now() - hit.at < CLASSIFY_TTL_MS) return hit.cls;
	let cls: 'internal' | 'external';
	try {
		await lookupAccount(canonicalRecipient(email));
		cls = 'internal';
	} catch (e) {
		if (e instanceof ApiCallError && e.status === 404 && isPlatformAddress(email)) {
			throw new SendError('recipient_unknown', m.send_error_no_account_at({ address: email }));
		}
		if (e instanceof ApiCallError && e.status === 404) {
			cls = 'external';
		} else {
			throw sendErrorFromApi(e, m.send_error_classify_failed());
		}
	}
	classifyCache.set(email, { cls, at: Date.now() });
	return cls;
}

async function pinnedInDirectory(address: string): Promise<boolean> {
	try {
		return (await getSeen(canonicalRecipient(address))) != null;
	} catch {
		return false;
	}
}

export interface DispatchRecipient {
	display?: string;
	address: string;
}

export interface DispatchInput {
	to: DispatchRecipient[];
	cc?: DispatchRecipient[];
	bcc?: DispatchRecipient[];
	replyTo?: DispatchRecipient;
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

export class DeliveredLeg {
	#held: { leg: string; messageId: string } | null = null;

	forget(): void {
		this.#held = null;
	}

	messageIdFor(leg: string): string | null {
		return this.#held?.leg === leg ? this.#held.messageId : null;
	}

	record(leg: string, messageId: string): void {
		this.#held = { leg, messageId };
	}
}

export interface DispatchOptions {
	acceptedKeys?: AcceptedKeys;
	approved?: ApprovedModes;
	beforeRetry?: () => Promise<void>;
	delivered?: DeliveredLeg;
}

function internalLeg(input: DispatchInput, internal: Set<string>): string {
	return JSON.stringify([
		[...internal].sort(),
		input.subject,
		input.body,
		input.bodyHtml ?? null,
		input.fromEmail ?? null,
		input.fromName ?? null,
		input.fromAliasId ?? null,
		input.inReplyToMessageId ?? null,
		(input.attachments ?? []).map((a) => [a.id, a.file.name, a.file.size, a.disposition, a.contentId ?? null])
	]);
}

function party(r: DispatchRecipient): ReplyParty {
	return { display: r.display ?? '', address: r.address };
}

function parties(list: DispatchRecipient[] | undefined): ReplyParty[] | undefined {
	return list && list.length ? list.map(party) : undefined;
}

function toComposeInput(input: DispatchInput): ComposeInput {
	return {
		to: input.to.map(party),
		cc: parties(input.cc),
		bcc: parties(input.bcc),
		replyTo: input.replyTo ? party(input.replyTo) : undefined,
		subject: input.subject,
		body: input.body,
		bodyHtml: input.bodyHtml,
		inReplyToMessageId: input.inReplyToMessageId,
		inReplyToHeader: input.inReplyToHeader,
		references: input.references,
		calendar: input.calendar,
		attachments: input.attachments,
		fromEmail: input.fromEmail,
		fromName: input.fromName,
		fromAliasId: input.fromAliasId,
		scheduledAt: input.scheduledAt
	};
}

async function sendMixed(
	input: DispatchInput,
	opts: DispatchOptions,
	classes: Map<string, 'internal' | 'external'>
): Promise<void> {
	if (input.scheduledAt) {
		throw new SendError('schedule_unsupported', mixedScheduleMessage());
	}
	const internalAddresses = new Set(
		[...classes].filter(([, cls]) => cls === 'internal').map(([addr]) => addr)
	);
	const externalOnly = (list: DispatchRecipient[] | undefined) =>
		(list ?? [])
			.filter((r) => classes.get(r.address.trim().toLowerCase()) === 'external')
			.map(party);
	const externalTo = externalOnly(input.to);
	const externalCc = externalOnly(input.cc);
	const externalBcc = externalOnly(input.bcc);
	const resolved = await resolveExternalKeys(
		[...externalTo, ...externalCc, ...externalBcc],
		opts.approved
	);
	const leg = internalLeg(input, internalAddresses);
	let sentMessageId = opts.delivered?.messageIdFor(leg) ?? null;
	if (!sentMessageId) {
		const sent = await sendInternalMessage(toComposeInput(input), {
			acceptedKeys: opts.acceptedKeys,
			deliverOnly: internalAddresses
		});
		sentMessageId = sent.messageId;
		opts.delivered?.record(leg, sentMessageId);
	}
	await sendExternalMessage(
		{
			to: externalTo,
			cc: externalCc.length ? externalCc : undefined,
			bcc: externalBcc.length ? externalBcc : undefined,
			replyTo: input.replyTo ? party(input.replyTo) : undefined,
			subject: input.subject,
			body: input.body,
			bodyHtml: input.bodyHtml,
			inReplyToHeader: input.inReplyToHeader,
			references: input.references,
			calendar: input.calendar,
			attachments: input.attachments,
			fromEmail: input.fromEmail,
			fromName: input.fromName,
			fromAliasId: input.fromAliasId,
			scheduledAt: input.scheduledAt,
			sentMessageId
		},
		{ resolved }
	);
	opts.delivered?.forget();
}

export async function dispatchSend(
	input: DispatchInput,
	opts: DispatchOptions = {}
): Promise<void> {
	try {
		await dispatchOnce(input, opts);
	} catch (e) {
		const accountId = auth.accountId;
		if (!(e instanceof SendError) || !accountId) throw e;
		if (e.code === 'alias_key_stale' && input.fromAliasId) {
			await aliasKeys.load(accountId);
		} else if (e.code === 'account_key_stale') {
			await accountKeys.load(accountId);
		} else if (e.code === 'crypto_generation_stale') {
			await refreshOwnKeys(accountId);
			await opts.beforeRetry?.();
		} else {
			throw e;
		}
		await dispatchOnce(input, opts);
	}
}

async function dispatchOnce(input: DispatchInput, opts: DispatchOptions): Promise<void> {
	try {
		await maySend();
		await dispatch(input, opts);
	} catch (e) {
		throw cryptoPolicyMessage(e) ? sendErrorFromApi(e, '') : e;
	}
}

async function dispatch(input: DispatchInput, opts: DispatchOptions): Promise<void> {
	const all = [...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])];
	if (all.length === 0) {
		throw new SendError('no_account', m.send_error_no_recipients());
	}

	const unique = [...new Set(all.map((r) => r.address.trim().toLowerCase()))];
	const results = await Promise.all(unique.map((a) => classifyAddress(a)));
	const classes = new Map(unique.map((a, i) => [a, results[i]]));
	const hasInternal = results.includes('internal');
	const hasExternal = results.includes('external');

	for (const [address, cls] of classes) {
		if (cls !== 'external') continue;
		if (opts.approved?.get(address) === 'internal' || (await pinnedInDirectory(address))) {
			throw encryptionDowngradeError(address);
		}
	}

	if (hasInternal && hasExternal) {
		await sendMixed(input, opts, classes);
		return;
	}

	if (hasExternal) {
		await sendExternalMessage(
			{
				to: input.to.map(party),
				cc: parties(input.cc),
				bcc: parties(input.bcc),
				replyTo: input.replyTo ? party(input.replyTo) : undefined,
				subject: input.subject,
				body: input.body,
				bodyHtml: input.bodyHtml,
				inReplyToHeader: input.inReplyToHeader,
				references: input.references,
				calendar: input.calendar,
				attachments: input.attachments,
				fromEmail: input.fromEmail,
				fromName: input.fromName,
				fromAliasId: input.fromAliasId,
				scheduledAt: input.scheduledAt
			},
			{ approved: opts.approved }
		);
		return;
	}

	await sendInternalMessage(toComposeInput(input), { acceptedKeys: opts.acceptedKeys });
}
