import type { MessageTrust } from './trust';
import type { MessagePreviewRecipient, MessagePreviewReplyTo, UnsubscribeLinks } from './preview';
import type { AttachmentChip } from './attachments';
import type { SentBy } from './sentBy';
import { initialsFor } from './initials';
import { locale } from './locale.svelte';
import { parseAddressList } from './address';
import { m } from '$paraglide/messages.js';
import { i18n } from '$core/i18n/locale.svelte';
import { dateFormat, dateParts, intlLocale } from '$core/i18n/intl';
import { customFolderRoute as customRoute } from './folderRoute';
import { isEmail } from '$core/email';

export { isEmail };

export {
	ROUTE_FOLDERS,
	customFolderId,
	customFolderRoute,
	customLabelId,
	customLabelRoute,
	isCollectionId,
	isMailFolderRoute,
	isRouteFolder,
	type CustomFolderRoute,
	type CustomLabelRoute,
	type MailFolderRoute,
	type RouteFolder
} from './folderRoute';

export type MailboxLocation = 'inbox' | 'archive' | 'sent' | 'trash';

export interface Folder {
	id: string;
	label: string;
	more?: boolean;
}

export interface Attachment {
	name: string;
	size: string;
}

export interface ThreadEntry {
	id?: string;
	from: string;
	fromAddr: string;
	bimiDomain?: string;
	unsubscribe?: UnsubscribeLinks;
	to: string;
	recipients?: MessagePreviewRecipient[];
	replyTo?: MessagePreviewReplyTo[];
	deliveredTo?: string;
	init: string;
	bg: string;
	fg: string;
	epoch: number;
	trust?: MessageTrust;
	me?: boolean;
	unread?: boolean;
	loaded?: boolean;
	body: string[];
	srcDoc?: string;
	quotedSrcDoc?: string;
	forwarded?: boolean;
	attachments?: AttachmentChip[];
	externalMessageId?: string;
	inReplyTo?: string;
	sentBy?: SentBy;
	senderMismatch?: boolean;
	labels?: string[];
	folder?: string;
}

export type RsvpStatus = 'accepted' | 'tentative' | 'declined';

export interface Message {
	id: string;
	folder: string;
	direction: 'sent' | 'received';
	from: string;
	fromAddr: string;
	bimiDomain?: string;
	unsubscribe?: UnsubscribeLinks;
	to: string;
	recipients?: MessagePreviewRecipient[];
	replyTo?: MessagePreviewReplyTo[];
	deliveredTo?: string;
	init: string;
	bg: string;
	fg: string;
	subj: string;
	labels: string[];
	labelCounts?: Record<string, number>;
	folderId?: string | null;
	returnsToArchive?: boolean;
	unread: boolean;
	starred: boolean;
	spam?: boolean;
	snoozedUntil?: string | null;
	prev: string;
	body: string[];
	html?: string;
	attachments?: Attachment[];
	thread?: ThreadEntry[];
	threadCount?: number;
	externalMessageId?: string;
	inReplyTo?: string;
	references?: string[];
	threadRootId?: string;
	rsvpStatus?: RsvpStatus;
	rsvpEventUid?: string;
	calendarMethod?: string;
	event?: import('./render/icalParse').CalendarEvent | null;
	sentBy?: SentBy;
	senderMismatch?: boolean;
	epoch: number;
	match?: SearchMatch;
}

export interface SearchSpan {
	start: number;
	end: number;
}

export interface SearchMatch {
	kind: 'message' | 'draft' | 'scheduled';
	matches: number;
	subjectSpans: SearchSpan[];
	excerpt: string | null;
	excerptSpans: SearchSpan[];
	clippedStart: boolean;
	clippedEnd: boolean;
	fields: number[];
	quoted: boolean;
	filename: string | null;
	place: string | null;
	ocrLow: boolean;
	channel: 'words' | 'meaning' | 'both' | null;
	channelLabel: string | null;
}

export function plainSubject(s: unknown): string {
	if (s == null) return '';
	return String(s).replace(/[\uFE0E\uFE0F\u20D0-\u20FF]/g, '');
}

export const FOLDERS: Folder[] = [
	{
		id: 'inbox',
		get label() {
			return m.mailbox_folder_inbox();
		}
	},
	{
		id: 'starred',
		get label() {
			return m.mailbox_folder_starred();
		}
	},
	{
		id: 'sent',
		get label() {
			return m.mailbox_folder_sent();
		}
	},
	{
		id: 'drafts',
		get label() {
			return m.mailbox_folder_drafts();
		}
	},
	{
		id: 'archive',
		get label() {
			return m.mailbox_folder_archive();
		}
	},
	{
		id: 'snoozed',
		get label() {
			return m.mailbox_folder_snoozed();
		},
		more: true
	},
	{
		id: 'scheduled',
		get label() {
			return m.mailbox_folder_scheduled();
		},
		more: true
	},
	{
		id: 'spam',
		get label() {
			return m.mailbox_folder_spam();
		},
		more: true
	},
	{
		id: 'trash',
		get label() {
			return m.mailbox_folder_trash();
		},
		more: true
	}
];

export function folderFromServer(
	mailboxState: 'inbox' | 'archive' | 'folder' | 'trash' | 'spam' | 'snoozed',
	direction: 'sent' | 'received',
	folderId?: string | null
): string {
	if (mailboxState === 'folder' && folderId) return customRoute(folderId);
	if (mailboxState === 'archive') return 'archive';
	if (mailboxState === 'trash') return 'trash';
	if (mailboxState === 'spam') return 'spam';
	if (mailboxState === 'snoozed') return 'snoozed';
	return direction === 'sent' ? 'sent' : 'inbox';
}

export type IdentityKind = 'Default' | 'Identity' | 'Alias';

export interface SendIdentity {
	name: string;
	email: string;
	init: string;
	bg: string;
	fg: string;
	org: string;
	kind: IdentityKind;
	addressId?: string;
	aliasId?: string;
}

export interface Contact {
	name: string;
	email: string;
	init: string;
	bg: string;
	fg: string;
}

export interface RecipientChip extends Contact {
	valid: boolean;
}

export function recipientChip(r: { name?: string; address: string }): RecipientChip {
	return {
		name: r.name ?? '',
		email: r.address,
		init: initialsFor(r.name ?? '', r.address),
		bg: 'var(--pine-100)',
		fg: 'var(--pine-700)',
		valid: isEmail(r.address)
	};
}

export function chipsFromInput(input: string, contacts: readonly Contact[] = []): RecipientChip[] {
	return parseAddressList(input).map((m) => {
		const known = contacts.find((c) => c.email.toLowerCase() === m.address.toLowerCase());
		if (known) return { ...known, valid: true };
		const display = m.name || m.address;
		return {
			name: display,
			email: m.address,
			init: (display[0] || '?').toUpperCase(),
			bg: 'var(--bg-raised)',
			fg: 'var(--fg-muted)',
			valid: isEmail(m.address)
		};
	});
}

const DAY_BUCKETS = ['Today', 'Earlier this week', 'Earlier'] as const;
export type DayBucket = (typeof DAY_BUCKETS)[number];
export const GROUP_ORDER: readonly DayBucket[] = DAY_BUCKETS;

const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);

const DAY_BUCKET_LABELS: Record<string, () => string> = {
	Today: () => m.mailbox_bucket_today(),
	'Earlier this week': () => m.mailbox_bucket_this_week(),
	Earlier: () => m.mailbox_bucket_earlier()
};

export function dayBucketLabel(b: string): string {
	return DAY_BUCKET_LABELS[b]?.() ?? b;
}

export function bucket(time: string): DayBucket {
	if (/^\d{1,2}:\d{2}$/.test(time)) return 'Today';
	if (WEEKDAYS.has(time)) return 'Earlier this week';
	return 'Earlier';
}

export function bucketFromEpoch(epoch: number, nowMs: number = Date.now()): DayBucket {
	const m = new Date(epoch);
	const n = new Date(nowMs);
	const sameDay =
		m.getFullYear() === n.getFullYear() &&
		m.getMonth() === n.getMonth() &&
		m.getDate() === n.getDate();
	if (sameDay) return 'Today';
	const diffMs = nowMs - epoch;
	const sixDays = 6 * 24 * 60 * 60 * 1000;
	if (diffMs >= 0 && diffMs < sixDays) return 'Earlier this week';
	return 'Earlier';
}

export function formatClock(date: Date): string {
	const h12 = locale.timeFormat === '12';
	return dateFormat(intlLocale(h12 ? 'en-US' : 'en-GB'), {
		hour: h12 ? 'numeric' : '2-digit',
		minute: '2-digit',
		hour12: h12,
		timeZone: locale.timeZone
	}).format(date);
}

export function formatWeekday(date: Date, long = false): string {
	return dateFormat(intlLocale('en-GB'), {
		weekday: long ? 'long' : 'short',
		timeZone: locale.timeZone
	}).format(date);
}

function monthFirst(date: Date, withYear: boolean): string {
	const p = dateParts(date, {
		month: 'short',
		day: withYear ? 'numeric' : '2-digit',
		year: withYear ? 'numeric' : undefined,
		timeZone: locale.timeZone
	});
	return withYear ? `${p.month} ${p.day}, ${p.year}` : `${p.month} ${p.day}`;
}

export function formatDateShort(date: Date): string {
	const z = locale.timeZone;
	switch (locale.dateFormat) {
		case 'mdy':
			if (i18n.locale !== 'en') return monthFirst(date, false);
			return dateFormat('en-US', { month: 'short', day: '2-digit', timeZone: z }).format(
				date
			);
		case 'iso':
			return dateFormat('en-CA', {
				month: '2-digit',
				day: '2-digit',
				timeZone: z
			}).format(date);
		default:
			return dateFormat(intlLocale('en-GB'), {
				day: '2-digit',
				month: 'short',
				timeZone: z
			}).format(date);
	}
}

export function formatDateLong(date: Date, pattern = locale.dateFormat): string {
	const z = locale.timeZone;
	switch (pattern) {
		case 'mdy':
			if (i18n.locale !== 'en') return monthFirst(date, true);
			return dateFormat('en-US', {
				month: 'short',
				day: 'numeric',
				year: 'numeric',
				timeZone: z
			}).format(date);
		case 'iso':
			return dateFormat('en-CA', {
				year: 'numeric',
				month: '2-digit',
				day: '2-digit',
				timeZone: z
			}).format(date);
		default:
			return dateFormat(intlLocale('en-GB'), {
				day: 'numeric',
				month: 'short',
				year: 'numeric',
				timeZone: z
			}).format(date);
	}
}

export function formatEventWhen(date: Date): string {
	return m.mailbox_event_when({
		weekday: formatWeekday(date),
		date: formatDateLong(date),
		time: formatClock(date)
	});
}

export function formatRowTime(date: Date, now: Date = new Date()): string {
	const sameDay =
		date.getFullYear() === now.getFullYear() &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate();
	if (sameDay) {
		return formatClock(date);
	}
	const diffMs = now.getTime() - date.getTime();
	const sixDays = 6 * 24 * 60 * 60 * 1000;
	if (diffMs >= 0 && diffMs < sixDays) {
		return formatWeekday(date);
	}
	return formatDateShort(date);
}

export type SortId = 'newest' | 'oldest';

export interface SortOption {
	id: SortId;
	label: string;
	icon: string;
}

export const SORT_OPTIONS: SortOption[] = [
	{
		id: 'newest',
		get label() {
			return m.mailbox_sort_newest();
		},
		icon: 'arrow-down'
	},
	{
		id: 'oldest',
		get label() {
			return m.mailbox_sort_oldest();
		},
		icon: 'arrow-up'
	}
];

export interface ListFilters {
	unread: boolean;
	starred: boolean;
	attach: boolean;
	labels: string[];
	direct?: boolean;
}

export const EMPTY_FILTERS: ListFilters = {
	unread: false,
	starred: false,
	attach: false,
	labels: [],
	direct: false
};

export function countActiveFilters(f: ListFilters): number {
	return (
		(f.unread ? 1 : 0) +
		(f.starred ? 1 : 0) +
		(f.attach ? 1 : 0) +
		(f.direct ? 1 : 0) +
		f.labels.length
	);
}

export function sortMessages(list: Message[], sort: SortId): Message[] {
	const arr = list.slice();
	if (sort === 'oldest') {
		arr.sort((a, b) => a.epoch - b.epoch || a.id.localeCompare(b.id));
	} else {
		arr.sort((a, b) => b.epoch - a.epoch || b.id.localeCompare(a.id));
	}
	return arr;
}

export function isDateSort(sort: SortId): boolean {
	return sort === 'newest' || sort === 'oldest';
}

export function formatWhenLong(date: Date, now: Date = new Date()): string {
	const clock = formatClock(date);
	const sameDay =
		date.getFullYear() === now.getFullYear() &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate();
	if (sameDay) return m.mailbox_when_today_at({ clock });
	const diffMs = now.getTime() - date.getTime();
	const sixDays = 6 * 24 * 60 * 60 * 1000;
	if (diffMs >= 0 && diffMs < sixDays) {
		return m.mailbox_when_day_at({ day: formatWeekday(date, true), clock });
	}
	return m.mailbox_when_day_at({ day: formatDateShort(date), clock });
}

export function formatWhenShort(date: Date, now: Date = new Date()): string {
	const sameDay =
		date.getFullYear() === now.getFullYear() &&
		date.getMonth() === now.getMonth() &&
		date.getDate() === now.getDate();
	return sameDay ? formatClock(date) : formatWhenLong(date, now);
}
