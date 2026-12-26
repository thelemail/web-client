<script lang="ts">
	import { ButtonGroup } from '$core/components/ui/button-group';
	import { m as msg } from '$paraglide/messages.js';
	import { onMount, untrack } from 'svelte';
	import Icon from '$core/components/Icon.svelte';
	import { Button } from '$core/components/ui/button';
	import * as DropdownMenu from '$core/components/ui/dropdown-menu';
	import { Segmented } from '$core/components/ui/segmented';
	import {
		faBoxArchive,
		faCheck,
		faCircleExclamation,
		faDownLeftAndUpRightToCenter,
		faEllipsis,
		faEnvelope,
		faLock,
		faPaperclip,
		faReply,
		faReplyAll,
		faSidebar,
		faTrashCan,
		faUpRightAndDownLeftFromCenter,
		faUsers,
		faXmark
	} from '@fortawesome/pro-regular-svg-icons';
	import EmailBody from './EmailBody.svelte';
	import RecipientField from './RecipientField.svelte';
	import { personAvatars } from '$core/stores/personAvatars.svelte';
	import SendingVeil from './SendingVeil.svelte';
	import InlineSendError, { type InlineErrorCode } from './InlineSendError.svelte';
	import AttachPreview from './AttachPreview.svelte';
	import FromPicker from './FromPicker.svelte';
	import { attachmentStatusText, hasFailedAttachment, sendBlock, sendBlockText } from './sendBlock';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import DirectoryFailModal from './DirectoryFailModal.svelte';
	import TofuModal from './TofuModal.svelte';
	import RichEditor from './editor/RichEditor.svelte';
	import EditorToolbar from './editor/EditorToolbar.svelte';
	import { SendError, type ApprovedModes } from './send';
	import { DeliveredLeg, dispatchSend } from './sendDispatch';
	import { acceptExternalKey } from '$core/api/externalKeys';
	import { getMessage } from '$core/api/messages';
	import type { MessageDetail } from '$core/api/types';
	import {
		recipientChip,
		type Message,
		type RecipientChip,
		type SendIdentity,
		type ThreadEntry
	} from './data';
	import type { MessagePreviewRecipient } from './preview';
	import { replySubject } from './subjects';
	import {
		dropReplyTo,
		effectiveReplyTo,
		replyTargets,
		switchReplyMode,
		type ReplyParty,
		type ReplySeed
	} from './replyRecipients';
	import {
		replyQuoteHtml,
		replyQuoteText,
		type QuoteSource
	} from './quote';
	import { loadMessageBody } from './bodySource';
	import { buildSrcDoc } from './render';
	import {
		loadDraftDoc,
		restoreDraftAttachments,
		DRAFT_DOC_VERSION,
		type DraftAttachmentMeta,
		type DraftDoc
	} from './draft';
	import { getDraft, deleteDraft } from '$core/api/drafts';
	import { DraftSaver, attachmentSig } from './draftSaver.svelte';
	import {
		autosaveAllowed,
		draftSaveStatus,
		mayClose,
		type DraftLoad,
		type DraftSaveFacts
	} from './draftSave';
	import { drafts, rowFromDoc } from '$core/stores/drafts.svelte';
	import { replyThreadHeaders, type ReplyThreadIds } from './threading';
	import { EncStatusTracker } from './encStatus.svelte';
	import { summarizeEncryption } from './encSummary';
	import { pendingSendGuards, type SendGuard } from './sendGuards';
	import SendGuardDialog from './SendGuardDialog.svelte';
	import { initialsFor } from './initials';
	import { chooseFrom, fromNeedsChoice, sendIdentityOf } from './identities';
	import { auth } from '$core/stores/auth.svelte';
	import { addresses } from '$core/stores/addresses.svelte';
	import { contacts } from '$core/stores/contacts.svelte';
	import { signatures } from '$core/stores/signatures.svelte';
	import { accountSettings } from '$core/stores/accountSettings.svelte';
	import { announceReplying, replyPresence } from '$core/stores/replyPresence.svelte';
	import { replyingLine } from './presence';
	import {
		applySignatureSeed,
		swapSignatureForAddress,
		insertSignature,
		removeSignature,
		hasRenderableHtml
	} from './signatureRegion';
	import type { Editor } from '@tiptap/core';
	import { holdRestart } from '$core/stores/restartGuard';
	import { holdLeave } from '$core/stores/leaveGuard';
	import {
		MAX_ATTACHMENT_BYTES,
		MAX_ATTACHMENTS,
		MAX_TOTAL_BYTES,
		UploadOrchestrator,
		type Attachment as ComposeAttachment
	} from './attachmentUpload';

	export type ReplyMode = 'reply' | 'all';

	type SendAfter = 'none' | 'archive';

	interface Props {
		m: Message;
		mode?: ReplyMode;
		seed?: ThreadEntry | null;
		canArchive?: boolean;
		onSent?: () => void;
		onSentAndArchive?: () => void;
		onClose?: () => void;
		draftId?: string | null;
		expanded?: boolean;
		pane?: boolean;
		onExpand?: (next: boolean) => void;
		onPane?: (next: boolean) => void;
		onMode?: (next: ReplyMode) => void;
	}

	let {
		m,
		mode = 'reply',
		seed = null,
		canArchive = false,
		onSent,
		onSentAndArchive,
		onClose,
		draftId = null,
		expanded = false,
		pane = true,
		onExpand,
		onPane,
		onMode
	}: Props = $props();

	const seedId = untrack(() => seed?.id ?? m.id);
	const seedRecipients: MessagePreviewRecipient[] = untrack(
		() => seed?.recipients ?? m.recipients ?? []
	);
	const seedSender: ReplyParty = untrack(() =>
		seed
			? { display: seed.me ? (auth.fullName ?? '') : seed.from, address: seed.fromAddr }
			: { display: m.from, address: m.fromAddr }
	);
	const seedSenderIsMe = untrack(() => (seed ? !!seed.me : m.direction === 'sent'));
	const seedReplyTo = untrack(() =>
		(seed?.folder ?? m.folder) === 'spam' ? [] : seed ? (seed.replyTo ?? []) : (m.replyTo ?? [])
	);
	const seedEpoch = untrack(() => seed?.epoch ?? m.epoch);

	function myEmails(): Set<string> {
		const mine = new Set<string>();
		for (const a of addresses.items) mine.add(a.email.toLowerCase());
		if (auth.email) mine.add(auth.email.toLowerCase());
		return mine;
	}

	let replySeedParties: ReplySeed = {
		sender: seedSender,
		senderIsMe: seedSenderIsMe,
		recipients: seedRecipients,
		replyTo: seedReplyTo
	};
	const partyChip = (p: ReplyParty) => recipientChip({ name: p.display || undefined, address: p.address });

	const seededChips = untrack(() => {
		const targets = replyTargets(replySeedParties, mode === 'all' ? 'all' : 'reply', myEmails());
		const added =
			mode === 'all'
				? switchReplyMode(
						{ ...replyTargets(replySeedParties, 'reply', myEmails()), bcc: [] },
						'all',
						replySeedParties,
						myEmails(),
						[],
						(p) => p.address,
						(p) => p
					).added
				: [];
		return { to: targets.to.map(partyChip), cc: targets.cc.map(partyChip), added };
	});

	let to = $state<RecipientChip[]>(seededChips.to);
	let cc = $state<RecipientChip[]>(seededChips.cc);
	let bcc = $state<RecipientChip[]>([]);
	let showCc = $state(seededChips.cc.length > 0);
	let addedByAll: string[] = seededChips.added;
	let appliedMode = untrack(() => mode);

	$effect(() => {
		const next = mode;
		if (next === appliedMode) return;
		const prev = appliedMode;
		appliedMode = next;
		untrack(() => {
			const switched = switchReplyMode(
				{ to, cc, bcc },
				next,
				replySeedParties,
				myEmails(),
				addedByAll,
				(c) => c.email,
				partyChip
			);
			to = switched.to;
			cc = switched.cc;
			addedByAll = switched.added;
			if (cc.length > 0) showCc = true;
		});
	});
	let replyToNotice = $state(untrack(() => effectiveReplyTo(replySeedParties, myEmails())));
	const replyToOffsite = $derived(replyToNotice.some((p) => p.offsite));
	const replyToList = $derived(replyToNotice.map((p) => p.address).join(', '));
	const senderDomain = $derived(seedSender.address.split('@').pop() ?? '');

	function replyToSenderInstead() {
		const dropped = dropReplyTo(
			{ to, cc },
			appliedMode === 'all' ? 'all' : 'reply',
			replySeedParties,
			myEmails(),
			addedByAll,
			(c) => c.email,
			partyChip
		);
		to = dropped.to;
		cc = dropped.cc;
		addedByAll = dropped.added;
		replySeedParties = dropped.seed;
		replyToNotice = [];
	}

	let showBcc = $state(false);
	let encOpen = $state(false);
	let ccFocus = $state(false);
	let bccFocus = $state(false);
	let subject = $state(untrack(() => replySubject(m.subj)));

	let text = $state('');
	let html = $state('');
	let status = $state<'idle' | 'sending'>('idle');
	let err = $state<SendError | null>(null);
	let attempts = $state(0);
	const delivered = new DeliveredLeg();
	let warn = $state(false);
	let editor: Editor | null = $state(null);
	let boxRef: HTMLDivElement | undefined = $state();
	let sendOpen = $state(false);

	const userIdentity = $derived<SendIdentity>({
		name: auth.fullName ?? auth.email ?? 'Me',
		email: auth.email ?? '',
		init: initialsFor(auth.fullName, auth.email),
		bg: 'var(--pine-100)',
		fg: 'var(--pine-700)',
		org: '',
		kind: 'Default'
	});
	const identityOptions = $derived<SendIdentity[]>(
		addresses.items.length === 0
			? [userIdentity]
			: addresses.sendable.map((a) => sendIdentityOf(a, auth.fullName))
	);
	let fromEmail = $state<string | null>(null);
	const from = $derived(chooseFrom(identityOptions, fromEmail));
	const ident = $derived<SendIdentity>(from.identity ?? userIdentity);
	const noSender = $derived(from.identity === null);
	let pinnedFrom = $state<{ email: string; name: string } | null>(null);
	const fromRevoked = $derived(
		fromNeedsChoice(from, pinnedFrom?.email ?? null, (e) => !!addresses.getByEmail(e)?.suspended)
	);
	const revokedFrom = $derived.by(() => {
		const gone = fromRevoked ? from.unavailable : null;
		if (!gone) return null;
		if (pinnedFrom && pinnedFrom.email.toLowerCase() === gone.toLowerCase()) return pinnedFrom;
		const addr = addresses.getByEmail(gone);
		return { email: gone, name: addr ? sendIdentityOf(addr, auth.fullName).name : gone };
	});
	const replyingAsAlias = $derived(ident.kind === 'Alias');
	const othersReplying = $derived(replyingLine(replyPresence.replying));

	$effect(() => {
		if (!replyingAsAlias) return;
		return announceReplying(seedId);
	});

	let identInit = $state(false);
	let fromOpen = $state(false);
	let fromPicker: ReturnType<typeof FromPicker> | undefined = $state();

	function addressedIdentityEmail(): string | null {
		const candidates: (string | undefined)[] = [
			seed?.deliveredTo,
			m.deliveredTo,
			...(m.thread ?? []).map((t) => t.deliveredTo),
			seed?.fromAddr,
			m.fromAddr,
			...seedRecipients.map((r) => r.address),
			...(m.recipients ?? []).map((r) => r.address),
			...(m.thread ?? []).flatMap((t) => (t.recipients ?? []).map((r) => r.address))
		];
		for (const address of candidates) {
			if (!address) continue;
			const own = addresses.getByRecipient(address);
			if (own) return own.email;
		}
		return auth.email;
	}

	$effect(() => {
		if (identInit || addresses.items.length === 0) return;
		fromEmail = addressedIdentityEmail();
		identInit = true;
	});

	let signatureSeeded = $state(false);
	let signatureOn = $state(false);
	let signatureChosen = $state(false);

	const replyAddress = $derived(addresses.getByEmail(ident.email));
	const signatureBody = $derived(signatures.bodyFor(replyAddress?.id ?? null));

	$effect(() => {
		if (!editor || !identInit || signatureSeeded) return;
		if (!signatures.loaded) return;
		const addr = addresses.getByEmail(ident.email);
		if (addr) {
			const body = signatures.effectiveFor(addr.id, 'reply');
			if (body) {
				applySignatureSeed(editor, body);
				signatureOn = true;
			}
		}
		signatureSeeded = true;
	});

	function toggleSignature(next: boolean) {
		if (!editor) return;
		signatureChosen = true;
		signatureOn = next;
		if (next) insertSignature(editor, signatureBody);
		else removeSignature(editor);
	}

	function pickIdentity(email: string) {
		fromOpen = false;
		const picked = identityOptions.find((o) => o.email === email);
		pinnedFrom = { email, name: picked?.name ?? email };
		if (email === ident.email && !revokedFrom) return;
		fromEmail = email;
		const addr = addresses.getByEmail(email);
		if (editor && signatureSeeded && addr) {
			const body = signatures.bodyFor(addr.id);
			const keep = signatureChosen
				? signatureOn
				: signatures.effectiveFor(addr.id, 'reply') !== null;
			signatureOn = keep && !!body.trim();
			swapSignatureForAddress(editor, signatureOn ? body : '');
		}
	}

	let attachments = $state<ComposeAttachment[]>([]);
	let fileInput: HTMLInputElement | undefined = $state();
	let attErr = $state<string | null>(null);
	const orchestrator = new UploadOrchestrator((a) => {
		attachments = attachments.map((x) => (x.id === a.id ? { ...a } : x));
	}, auth.accountId ?? '');

	function recipientAddresses(): string[] {
		return [...to, ...cc, ...bcc].filter((c) => c.valid).map((c) => c.email);
	}

	function formatSize(n: number): string {
		if (n >= 1024 * 1024) return msg.mail_size_mb({ size: (n / (1024 * 1024)).toFixed(1) });
		if (n >= 1024) return msg.mail_size_kb({ size: (n / 1024).toFixed(1) });
		return msg.mail_size_bytes({ size: n });
	}

	function totalBytes(): number {
		return attachments.reduce((acc, a) => acc + a.file.size, 0);
	}

	function addFiles(files: FileList | File[]) {
		attErr = null;
		for (const file of Array.from(files)) {
			if (attachments.length >= MAX_ATTACHMENTS) {
				attErr = msg.mail_compose_att_max_count({ count: MAX_ATTACHMENTS });
				return;
			}
			if (file.size > MAX_ATTACHMENT_BYTES) {
				attErr = msg.mail_compose_att_too_large({ name: file.name, size: formatSize(MAX_ATTACHMENT_BYTES) });
				continue;
			}
			if (totalBytes() + file.size > MAX_TOTAL_BYTES) {
				attErr = msg.mail_compose_att_total_too_large({ size: formatSize(MAX_TOTAL_BYTES) });
				continue;
			}
			const att: ComposeAttachment = {
				id: crypto.randomUUID(),
				file,
				status: 'queued',
				progress: 0,
				disposition: 'attachment'
			};
			attachments = [...attachments, att];
			void orchestrator.startUpload(att, recipientAddresses(), Math.max(0, attachments.findIndex((x) => x.id === att.id)));
		}
	}

	function pickFiles() {
		fileInput?.click();
	}

	function onFileInputChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		if (input.files) addFiles(input.files);
		input.value = '';
	}

	function removeAttachment(id: string) {
		attachments = attachments.filter((a) => a.id !== id);
	}

	function retryAttachment(id: string) {
		const a = attachments.find((x) => x.id === id);
		if (!a || (a.status !== 'error' && a.status !== 'cancelled')) return;
		void orchestrator.startUpload(a, recipientAddresses(), Math.max(0, attachments.indexOf(a)));
	}

	let dragging = $state(false);

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		if (e.dataTransfer?.files) addFiles(e.dataTransfer.files);
	}

	function onDragOver(e: DragEvent) {
		e.preventDefault();
		if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) dragging = true;
	}

	function onDragLeave(e: DragEvent) {
		if (e.relatedTarget instanceof Node && boxRef?.contains(e.relatedTarget)) return;
		dragging = false;
	}

	let quote = $state<{ html: string; text: string } | null>(null);
	let quoteRemoved = $state(false);
	let showQuote = $state(false);
	let threadIds = $state<ReplyThreadIds | null>(null);

	const quoteSrcDoc = $derived(quote ? buildSrcDoc(quote.html, false) : null);

	function partyLine(list: MessagePreviewRecipient[]): string {
		return list
			.map((r) => (r.display && r.display !== r.address ? `${r.display} <${r.address}>` : r.address))
			.join(', ');
	}

	function quoteSourceFrom(htmlSrc: string | undefined, textSrc: string | undefined): QuoteSource {
		const toKind = seedRecipients.filter((r) => r.kind === 'to');
		const ccKind = seedRecipients.filter((r) => r.kind === 'cc');
		return {
			fromDisplay: seedSender.display,
			fromAddress: seedSender.address,
			toLine: toKind.length ? partyLine(toKind) : (seed?.to ?? m.to ?? ''),
			ccLine: ccKind.length ? partyLine(ccKind) : undefined,
			epoch: seedEpoch,
			subject: m.subj,
			html: htmlSrc,
			text: textSrc
		};
	}

	function fallbackQuoteText(): string {
		const fromSeed = seed?.body?.join('\n\n') ?? '';
		if (fromSeed.trim()) return fromSeed.trim();
		const fromBody = m.body?.length ? m.body.join('\n\n') : '';
		return (fromBody || m.prev || '').trim();
	}

	function setQuote(htmlSrc: string | undefined, textSrc: string | undefined) {
		const src = quoteSourceFrom(htmlSrc, textSrc);
		quote = { html: replyQuoteHtml(src), text: replyQuoteText(src) };
	}

	function threadIdsFrom(detail: MessageDetail): ReplyThreadIds {
		return {
			seedId,
			externalMessageId: detail.externalMessageId ?? undefined,
			references: detail.references ?? undefined
		};
	}

	async function initFromDetail(): Promise<void> {
		const accountId = auth.accountId;
		if (accountId) {
			try {
				const { detail, render } = await loadMessageBody(accountId, seedId, {
					stripTracking: accountSettings.privacy.stripTrackingParams
				});
				threadIds = threadIdsFrom(detail);
				if (render.contentHtml || render.contentText) {
					setQuote(render.contentHtml, render.contentText);
				} else {
					setQuote(undefined, fallbackQuoteText());
				}
				return;
			} catch {
				setQuote(undefined, fallbackQuoteText());
				return;
			}
		}
		setQuote(undefined, fallbackQuoteText());
	}

	const openedDraftId = untrack(() => draftId);
	const draftAccountId = untrack(() => auth.accountId) ?? '';
	const draftAccountEmail = untrack(() => auth.email) ?? '';
	const replySource = untrack(() => m.id);
	let load = $state<DraftLoad>(openedDraftId ? 'loading' : 'ready');
	let closing = $state(false);
	let pendingBody = $state<string | null>(null);
	let afterBody: (() => void) | null = null;

	const initPromise = untrack(() => initFromDetail());

	function draftRecipients(chips: RecipientChip[]) {
		return chips
			.filter((c) => c.email.trim())
			.map((c) => ({ name: c.name || undefined, address: c.email }));
	}

	function replyDoc(metas: DraftAttachmentMeta[]): DraftDoc {
		const headers = threadIds ? replyThreadHeaders(threadIds) : null;
		return {
			v: DRAFT_DOC_VERSION,
			from: revokedFrom ?? { email: ident.email, name: ident.name },
			to: draftRecipients(to),
			cc: draftRecipients(cc),
			bcc: draftRecipients(bcc),
			subject,
			bodyHtml: html,
			bodyText: text,
			inReplyToMessageId: headers?.inReplyToMessageId ?? seedId,
			inReplyToHeader: headers?.inReplyToHeader,
			references: headers?.references,
			reply: { source: replySource, seed: seedId, mode, quoteRemoved },
			attachments: metas
		};
	}

	function replyKey(): string {
		return `${JSON.stringify(replyDoc([]))}|${attachmentSig(attachments)}`;
	}

	function replyWorth(): boolean {
		if (text.trim() !== '') return true;
		return attachments.length > 0;
	}

	const saver = new DraftSaver(
		draftAccountId,
		{
			allowed: () => !!draftAccountId && autosaveAllowed(load, status === 'sending'),
			key: replyKey,
			worth: replyWorth,
			attachments: () => attachments,
			doc: replyDoc,
			saved: (id, doc) => {
				if (auth.accountId === draftAccountId) drafts.upsertLocal(rowFromDoc(id, doc));
			}
		},
		openedDraftId
	);

	const replyDirty = $derived(replyKey() !== saver.lastKey && (saver.id !== null || replyWorth()));
	const saveFacts = $derived<DraftSaveFacts>({
		load,
		saving: saver.saving,
		failed: saver.failed,
		dirty: replyDirty,
		persisted: saver.persisted
	});
	const saveStatus = $derived(draftSaveStatus(saveFacts));
	const attStatus = $derived(load === 'ready' ? attachmentStatusText(attachments) : null);
	const attFailed = $derived(hasFailedAttachment(attachments));

	$effect(() => {
		void to;
		void cc;
		void bcc;
		void html;
		void subject;
		void quoteRemoved;
		void mode;
		void threadIds;
		void attachmentSig(attachments);
		void ident.email;
		void ident.name;
		if (!autosaveAllowed(load, status === 'sending')) return;
		saver.schedule();
	});

	$effect(() => {
		const ed = editor;
		const body = pendingBody;
		if (!ed || body === null) return;
		untrack(() => {
			pendingBody = null;
			ed.commands.setContent(body, { emitUpdate: true });
			html = ed.getHTML();
			text = ed.getText();
			const done = afterBody;
			afterBody = null;
			done?.();
		});
	});

	async function hydrateReply(id: string): Promise<void> {
		load = 'loading';
		if (!draftAccountId) {
			load = 'failed';
			return;
		}
		try {
			const detail = await getDraft(id);
			const doc = await loadDraftDoc(draftAccountId, detail);
			identInit = true;
			signatureSeeded = true;
			signatureChosen = true;
			fromEmail = doc.from.email;
			pinnedFrom = doc.from;
			to = doc.to.map(recipientChip);
			cc = doc.cc.map(recipientChip);
			bcc = doc.bcc.map(recipientChip);
			if (cc.length) showCc = true;
			if (bcc.length) showBcc = true;
			subject = doc.subject;
			quoteRemoved = !!doc.reply?.quoteRemoved;
			let restoreFailed = false;
			if (doc.attachments.length > 0 && detail.attachmentsBundle) {
				try {
					const restored = await restoreDraftAttachments(draftAccountId, doc, detail.attachmentsBundle);
					const added: ComposeAttachment[] = restored.map((r) => ({
						id: crypto.randomUUID(),
						file: r.file,
						status: 'queued',
						progress: 0,
						disposition: r.disposition,
						contentId: r.contentId
					}));
					attachments = [...attachments, ...added];
					for (const att of added) {
						void orchestrator.startUpload(att, recipientAddresses(), Math.max(0, attachments.findIndex((x) => x.id === att.id)));
					}
				} catch {
					restoreFailed = true;
					attErr = msg.mail_compose_restore_att_failed({
						name: doc.attachments.map((a) => a.filename).join(', ')
					});
				}
			}
			afterBody = () => {
				if (restoreFailed) {
					saver.keepUnrestored(doc.attachments);
					saver.lastKey = replyKey();
				} else {
					saver.baseline(replyKey(), attachments, doc.attachments);
				}
				load = 'ready';
				queueMicrotask(() => editor?.commands.focus('end'));
			};
			pendingBody = doc.bodyHtml;
		} catch {
			load = 'failed';
		}
	}

	async function closeKeepingDraft(): Promise<void> {
		if (closing || !onClose) return;
		if (load !== 'ready') {
			saver.cancel();
			onClose();
			return;
		}
		closing = true;
		try {
			await saver.settle();
		} finally {
			closing = false;
		}
		if (mayClose(saveFacts)) onClose();
	}

	function forgetDraft(): void {
		const id = saver.release();
		if (!id) return;
		if (auth.accountId === draftAccountId) drafts.remove(id);
		void deleteDraft(id).catch(() => {});
	}

	const encTracker = new EncStatusTracker();
	const allRecipients = $derived([...to, ...cc, ...bcc]);
	$effect(() => {
		encTracker.track(allRecipients.filter((c) => c.valid).map((c) => c.email));
	});
	function encStatusFor(email: string) {
		return encTracker.statusFor(email);
	}
	const encSummary = $derived(
		summarizeEncryption(allRecipients.filter((c) => c.valid).map((c) => encStatusFor(c.email)))
	);

	const validCount = $derived(allRecipients.filter((c) => c.valid).length);
	const hasInvalid = $derived(allRecipients.some((c) => !c.valid));
	const bodyOk = $derived(text.trim().length > 0);
	const block = $derived(sendBlock({ noSender, revokedFrom: revokedFrom?.email ?? null, attachments }));
	const canSend = $derived(validCount > 0 && !hasInvalid && bodyOk && status !== 'sending' && !block);

	function showBlock(): void {
		warn = true;
		if (!block) return;
		if (block.kind === 'from') fromPicker?.choose();
		else if (block.kind === 'attachment-failed') {
			const at = boxRef?.querySelector<HTMLElement>(`[data-retry="${block.id}"]`);
			(at ?? boxRef?.querySelector<HTMLElement>('.apv-card.failed .apv-act'))?.focus();
		}
	}

	const INLINE_CODES = new Set<SendError['code']>([
		'recipient_unknown',
		'account_key_stale',
		'crypto_generation_stale',
		'account_key_unverified',
		'account_key_unchecked',
		'locked',
		'no_account',
		'encrypt',
		'encryption_downgrade',
		'encryption_unsupported',
		'recipient_key_invalid',
		'rate_limited',
		'malware_blocked',
		'update_required',
		'rejected',
		'server_error',
		'network'
	]);
	const inlineRetryAfter = $derived(
		err?.payload?.kind === 'rate_limited' ? err.payload.retryAfterSeconds : 0
	);
	const inlineErr = $derived(err && INLINE_CODES.has(err.code) ? err : null);
	const primaryRecip = $derived(
		allRecipients.find((c) => c.valid) ?? { name: '', email: msg.mail_compose_this_recipient() }
	);
	const failedAddress = $derived.by(() => {
		const p = err?.payload;
		if (!p) return null;
		if (
			p.kind === 'tofu' ||
			p.kind === 'directory' ||
			p.kind === 'external-key-change' ||
			p.kind === 'encryption_downgrade' ||
			p.kind === 'encryption_unsupported'
		) {
			return p.address;
		}
		return null;
	});
	const modalRecip = $derived(
		failedAddress
			? (allRecipients.find((c) => c.email.toLowerCase() === failedAddress.toLowerCase()) ?? {
					name: '',
					email: failedAddress
				})
			: primaryRecip
	);

	$effect(() => {
		void to;
		void cc;
		void bcc;
		void subject;
		void text;
		warn = false;
		err = null;
	});

	const modeLabel = $derived(mode === 'all' ? msg.mail_reader_reply_all() : msg.mail_reader_reply());

	let lastFocus: HTMLElement | null = null;

	function trackFocus(e: FocusEvent) {
		const t = e.target;
		if (t instanceof HTMLElement && !t.closest('.rt')) lastFocus = t;
	}

	function toggleExpand() {
		onExpand?.(!expanded);
		const back = lastFocus;
		queueMicrotask(() => {
			if (back?.isConnected && !back.closest('.ProseMirror')) back.focus();
			else editor?.commands.focus();
		});
	}

	function handleKey(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		if (fromOpen) {
			fromOpen = false;
			e.stopPropagation();
		}
	}

	function focusTo() {
		boxRef?.querySelector<HTMLInputElement>('.recip-input')?.focus();
	}

	const clearErr = () => {
		err = null;
		attempts = 0;
	};
	const dismiss = () => clearErr();
	const editRecipient = () => {
		clearErr();
		setTimeout(focusTo, 0);
	};
	const unlockVault = () => {
		err = null;
	};

	function discard() {
		forgetDraft();
		text = '';
		html = '';
		attachments = [];
		orchestrator.cancel();
		attErr = null;
		quoteRemoved = false;
		editor?.commands.clearContent();
		clearErr();
		onClose?.();
	}

	const acceptedKeys = new Map<string, string>();
	let approved: ApprovedModes = new Map();

	async function performSend(after: SendAfter = 'none') {
		if (!canSend || load !== 'ready') {
			showBlock();
			return;
		}
		sendOpen = false;
		pendingAfter = after;
		const validTo = to.filter((c) => c.valid);
		const validCc = cc.filter((c) => c.valid);
		const validBcc = bcc.filter((c) => c.valid);
		status = 'sending';
		err = null;
		try {
			await initPromise;
			let ids = threadIds;
			if (!ids) {
				try {
					ids = threadIdsFrom(await getMessage(seedId));
					threadIds = ids;
				} catch {
					throw new SendError(
						'network',
						msg.mail_compose_link_failed()
					);
				}
			}
			const headers = replyThreadHeaders(ids);
			if (attachments.length > 0) {
				await orchestrator.ensureRecipientCopies(attachments, recipientAddresses(), { acceptedKeys });
			}
			const bodyStr = text.trim();
			const htmlHasContent = !!bodyStr || hasRenderableHtml(html);
			const q = quoteRemoved ? null : quote;
			const chip = (c: RecipientChip) => ({ display: c.name, address: c.email });
			await dispatchSend(
				{
					to: validTo.map(chip),
					cc: validCc.length ? validCc.map(chip) : undefined,
					bcc: validBcc.length ? validBcc.map(chip) : undefined,
					subject: subject.trim(),
					body: q ? (bodyStr ? `${bodyStr}\n\n${q.text}` : q.text) : bodyStr,
					bodyHtml: (q ? `${htmlHasContent ? html : ''}${q.html}` : html) || undefined,
					inReplyToMessageId: headers.inReplyToMessageId,
					inReplyToHeader: headers.inReplyToHeader,
					references: headers.references,
					attachments: attachments.length > 0 ? attachments : undefined,
					fromEmail: ident.email,
					fromName: ident.name,
					fromAliasId: ident.aliasId
				},
				{
					acceptedKeys,
					approved,
					delivered,
					beforeRetry: async () => {
						if (attachments.length > 0) {
							await orchestrator.ensureRecipientCopies(attachments, recipientAddresses(), { acceptedKeys });
						}
					}
				}
			);
			status = 'idle';
			attempts = 0;
			forgetDraft();
			if (after === 'archive' && canArchive) onSentAndArchive?.();
			else onSent?.();
		} catch (e) {
			status = 'idle';
			if (e instanceof SendError) {
				err = e;
				if (e.code === 'encryption_downgrade') encTracker.recheck(recipientAddresses());
				attempts = e.code === 'encrypt' ? attempts + 1 : 0;
			} else {
				err = new SendError('unknown', e instanceof Error ? e.message : msg.mail_compose_send_failed());
				attempts = 0;
			}
		}
	}

	let pendingAfter: SendAfter = 'none';
	let guards = $state<SendGuard[]>([]);
	let guardedRun: (() => void) | null = null;

	let settlingKeys = false;

	function guardedSend(run: () => void): void {
		if (!canSend) {
			run();
			return;
		}
		if (settlingKeys) return;
		const statuses = allRecipients.filter((c) => c.valid).map((c) => encStatusFor(c.email));
		if (statuses.some((s) => s === 'checking' || s === 'failed')) {
			settlingKeys = true;
			void encTracker
				.settle(allRecipients.filter((c) => c.valid).map((c) => c.email))
				.then(() => {
					settlingKeys = false;
					evaluateGuards(run);
				});
			return;
		}
		evaluateGuards(run);
	}

	function evaluateGuards(run: () => void): void {
		approved = encTracker.approvals(recipientAddresses());
		const next = pendingSendGuards({
			settings: accountSettings.composing,
			statuses: allRecipients.filter((c) => c.valid).map((c) => encStatusFor(c.email))
		});
		if (next.length === 0) {
			run();
			return;
		}
		sendOpen = false;
		guards = next;
		guardedRun = run;
	}

	function confirmGuards(): void {
		const run = guardedRun;
		guards = [];
		guardedRun = null;
		run?.();
	}

	function cancelGuards(): void {
		guards = [];
		guardedRun = null;
	}

	const runSend = () => guardedSend(() => performSend('none'));
	const sendAndArchive = () => guardedSend(() => performSend('archive'));
	const retrySend = () => performSend(pendingAfter);
	const trustAndSend = () => {
		const payload = err?.payload;
		if (payload?.kind === 'tofu') acceptedKeys.set(payload.address, payload.currentFingerprintHex);
		return performSend(pendingAfter);
	};
	async function acceptExternalAndSend() {
		const payload = err?.payload;
		if (payload?.kind === 'external-key-change') {
			try {
				await acceptExternalKey(payload.address, payload.currentFingerprintB64);
			} catch {
				err = new SendError('unknown', msg.mail_compose_accept_key_failed());
				return;
			}
		}
		await performSend(pendingAfter);
	}

	onMount(() => {
		void contacts.ensureLoaded();
		const t = setTimeout(() => boxRef?.scrollIntoView({ block: 'start' }), 0);
		if (openedDraftId) void hydrateReply(openedDraftId);
		const release = holdRestart(async () => {
			if (status === 'sending') return msg.mail_compose_hold_sending();
			if (load !== 'ready') return null;
			await saver.settle();
			return replyDirty ? msg.mail_compose_hold_reply_unsaved() : null;
		});
		const releaseLeave = holdLeave({
			pending: () => load === 'ready' && (replyDirty || saver.saving || saver.failed),
			settle: async () => {
				await saver.settle();
				return mayClose(saveFacts);
			},
			focus: () => {
				boxRef?.scrollIntoView({ block: 'nearest' });
				editor?.commands.focus('end');
			}
		});
		return () => {
			clearTimeout(t);
			releaseLeave();
			if (load === 'ready' && replyDirty) void saver.save();
			else saver.cancel();
			release();
		};
	});
</script>

<svelte:document onkeydown={handleKey} />

<div
	class="replybox"
	class:expanded
	class:paneless={expanded && !pane}
	role="group"
	aria-label={modeLabel}
	bind:this={boxRef}
	onfocusin={trackFocus}
	ondragover={onDragOver}
	ondragleave={onDragLeave}
	ondrop={onDrop}
>
	<div class="rt">
		{#if expanded && onMode}
			<Segmented
				class="rt-mode"
				aria-label={msg.mail_compose_reply_mode()}
				disabled={status === 'sending'}
				bind:value={() => mode, (next) => onMode?.(next)}
				options={[
					{ value: 'reply', label: msg.mail_reader_reply(), icon: faReply },
					{ value: 'all', label: msg.mail_reader_reply_all(), icon: faReplyAll }
				]}
			/>
		{:else}
			<h2 class="rt-t">{modeLabel}</h2>
		{/if}
		{#if draftAccountEmail}
			<span class="rt-acct" title={draftAccountEmail}>{msg.mail_compose_in_account({ account: draftAccountEmail })}</span>
		{/if}
		{#if (saveStatus !== 'idle' && saveStatus !== 'load-failed') || attStatus}
			<span class="rt-save" data-state={saveStatus} class:att={attFailed} role="status">
				{#if attFailed}<Icon icon={faCircleExclamation} size={14} />{:else if saveStatus === 'saved'}<Icon icon={faCheck} size={14} />{/if}{saveStatus === 'loading'
					? msg.mail_compose_opening()
					: saveStatus === 'saving'
						? msg.mail_compose_saving()
						: saveStatus === 'saved'
							? msg.mail_compose_draft_saved()
							: saveStatus === 'failed'
								? msg.mail_compose_not_saved()
								: saveStatus === 'idle'
									? msg.mail_compose_draft()
									: msg.mail_compose_unsaved()}{#if attStatus}{` · ${attStatus}`}{/if}
			</span>
		{/if}
		{#if onExpand}
			<span class="rt-acts">
				{#if expanded && onPane}
					<Button
						variant="ghost"
						size="icon-sm"
						class="rt-pane"
						tooltip={pane ? msg.mail_compose_hide_conversation() : msg.mail_compose_show_conversation()}
						aria-pressed={pane}
						onclick={() => onPane(!pane)}
					>
						<Icon icon={faSidebar} size={16} />
					</Button>
				{/if}
				<Button
					variant="ghost"
					size="icon-sm"
					class="rt-size"
					tooltip={expanded ? msg.mail_compose_collapse() : msg.mail_compose_expand()}
					aria-pressed={expanded}
					onclick={toggleExpand}
				>
					{#if expanded}<Icon icon={faDownLeftAndUpRightToCenter} size={16} />{:else}<Icon icon={faUpRightAndDownLeftFromCenter} size={16} />{/if}
				</Button>
			</span>
		{/if}
		{#if onClose}
			<span class="rt-rule" aria-hidden="true"></span>
			<Button
				variant="ghost"
				size="icon-sm"
				tooltip={msg.common_close()}
				busy={closing}
				disabled={status === 'sending'}
				onclick={() => void closeKeepingDraft()}
			>
				<Icon icon={faXmark} size={16} />
			</Button>
		{/if}
	</div>
	<div class="rbx-mid">
		<FromPicker
			bind:this={fromPicker}
			bind:open={fromOpen}
			options={identityOptions}
			current={ident}
			revoked={revokedFrom}
			{noSender}
			account={draftAccountEmail}
			avatarUrl={auth.avatarUrl}
			onPick={pickIdentity}
			onManage={() => void goto(`/u/${page.params.slot ?? '0'}/settings/addresses`)}
		/>
		{#if othersReplying}
			<div class="cnote" role="status"><Icon icon={faUsers} size={14} />{othersReplying}</div>
		{/if}
		{#if replyToNotice.length > 0}
			<div class={replyToOffsite ? 'cwarn' : 'cnote'} role="status">
				<Icon icon={faCircleExclamation} size={14} />
				<span class="cwarn-t">
					{replyToOffsite
						? msg.mail_compose_reply_to_offsite({ list: replyToList, domain: senderDomain })
						: msg.mail_compose_reply_to_note({ list: replyToList })}
				</span>
				<Button variant="neutral" size="sm" class="cwarn-btn" onclick={replyToSenderInstead}>
					{msg.mail_compose_reply_to_sender_instead()}
				</Button>
			</div>
		{/if}

		{#snippet ccBccSlot()}
			<div class="ccbcc">
				{#if !showCc}
					<Button
						variant="ghost"
						size="xs"
						onclick={() => {
							showCc = true;
							ccFocus = true;
						}}>{msg.mail_recip_cc()}</Button
					>
				{/if}
				{#if !showBcc}
					<Button
						variant="ghost"
						size="xs"
						onclick={() => {
							showBcc = true;
							bccFocus = true;
						}}>{msg.mail_recip_bcc()}</Button
					>
				{/if}
			</div>
		{/snippet}

		<RecipientField
			avatarUrl={email => personAvatars.avatarUrl(email)}
			label="To"
			chips={to}
			setChips={(next) => (to = next)}
			contacts={contacts.items}
			rightSlot={ccBccSlot}
			{encStatusFor}
		/>

		{#if showCc}
			<RecipientField
				avatarUrl={email => personAvatars.avatarUrl(email)}
				label="Cc"
				chips={cc}
				setChips={(next) => (cc = next)}
				contacts={contacts.items}
				autoFocus={ccFocus}
				{encStatusFor}
				onRemoveField={() => {
					cc = [];
					showCc = false;
					ccFocus = false;
				}}
			/>
		{/if}

		{#if showBcc}
			<RecipientField
				avatarUrl={email => personAvatars.avatarUrl(email)}
				label="Bcc"
				chips={bcc}
				setChips={(next) => (bcc = next)}
				contacts={contacts.items}
				autoFocus={bccFocus}
				{encStatusFor}
				onRemoveField={() => {
					bcc = [];
					showBcc = false;
					bccFocus = false;
				}}
			/>
		{/if}

		<div class="cenc" data-tone={encSummary.tone}>
			{#if encSummary.tone === 'none' || encSummary.tone === 'partial'}
				<Icon icon={faEnvelope} size={15} />
			{:else if encSummary.tone === 'unknown'}
				<Icon icon={faCircleExclamation} size={15} />
			{:else}
				<Icon icon={faLock} size={15} />
			{/if}
			<span class="cenc-t">{encSummary.label}</span>
			<Button variant="link" aria-expanded={encOpen} onclick={() => (encOpen = !encOpen)}>
				{msg.mail_compose_enc_details()}
			</Button>
		</div>
		{#if encOpen}
			<p class="cenc-more">{encSummary.title}</p>
		{/if}

		<div class="cfield subj">
			<span class="recip-label">{msg.mail_compose_subject()}</span>
			<span class="subj-static" title={subject}>{subject}</span>
		</div>

		<RichEditor
			bind:html
			bind:text
			bind:editor
			placeholder={msg.mail_compose_write_reply()}
			disabled={status === 'sending' || load !== 'ready'}
			autofocus
			class="cbody reply"
		/>

		{#if quote && !quoteRemoved}
			<div class="rq">
				<Button
					variant="neutral"
					size="xs"
					class="quoted-toggle"
					title={showQuote ? msg.mail_compose_hide_quoted() : msg.mail_compose_show_quoted()}
					aria-expanded={showQuote}
					onclick={() => (showQuote = !showQuote)}
				>
					<Icon icon={faEllipsis} size={16} />
				</Button>
				<span class="rq-lbl">{msg.mail_compose_quoted_text()}</span>
				<Button
					variant="ghost"
					size="icon-xs"
					title={msg.mail_compose_remove_quoted()}
					onclick={() => {
						quoteRemoved = true;
						showQuote = false;
					}}
				>
					<Icon icon={faXmark} size={13} />
				</Button>
			</div>
			{#if showQuote && quoteSrcDoc}
				<div class="rq-view">
					<EmailBody srcDoc={quoteSrcDoc} />
				</div>
			{/if}
		{/if}

		<EditorToolbar
			{editor}
			signature={{
				present: !!signatureBody.trim(),
				on: signatureOn,
				onToggle: toggleSignature
			}}
		>
			{#snippet extra()}
				<Button variant="ghost" size="sm" onclick={pickFiles}>
					<Icon icon={faPaperclip} size={16} />{msg.mail_compose_attach()}
				</Button>
			{/snippet}
		</EditorToolbar>

		{#if warn && !canSend && block?.kind !== 'no-sender' && status !== 'sending'}
			<div class="cwarn" role="alert">
				<Icon icon={faCircleExclamation} size={14} />
				{block
					? sendBlockText(block)
					: hasInvalid
						? msg.mail_compose_invalid_addresses()
						: validCount === 0
							? msg.mail_compose_need_recipient()
							: msg.mail_compose_need_body()}
			</div>
		{/if}

		{#if inlineErr}
			<InlineSendError
				code={inlineErr.code as InlineErrorCode}
				{attempts}
				recipient={modalRecip}
				retryAfterSeconds={inlineRetryAfter}
				message={inlineErr.message}
				onEditRecipient={editRecipient}
				onUnlock={unlockVault}
				onRetry={retrySend}
				onDismiss={dismiss}
			/>
		{:else if err && err.code === 'unknown'}
			<div class="cwarn">
				<Icon icon={faCircleExclamation} size={14} />
				{err.message}
			</div>
		{/if}

		<AttachPreview files={attachments} onRemove={removeAttachment} onRetry={retryAttachment} rows />

		{#if attErr}
			<div class="cwarn"><Icon icon={faCircleExclamation} size={14} />{attErr}</div>
		{/if}

		{#if load === 'failed'}
			<div class="cwarn" role="alert">
				<Icon icon={faCircleExclamation} size={14} />
				<span class="cwarn-t">{msg.mail_compose_open_draft_failed()} {msg.mail_compose_draft_untouched()}</span>
				{#if openedDraftId}
					<Button variant="neutral" size="sm" class="cwarn-btn" onclick={() => void hydrateReply(openedDraftId)}>
						{msg.common_retry()}
					</Button>
				{/if}
			</div>
		{:else if saveStatus === 'failed'}
			<div class="cwarn" role="alert">
				<Icon icon={faCircleExclamation} size={14} />
				<span class="cwarn-t">{saver.failure === 'network' ? msg.mail_compose_save_failed_network() : saver.failure === 'device' ? msg.mail_compose_save_failed_device() : msg.mail_compose_save_failed()}</span>
				<Button variant="neutral" size="sm" class="cwarn-btn" onclick={() => void saver.save()}>{msg.common_retry()}</Button>
			</div>
		{/if}
	</div>

	<div class="rf">
		<div class="rf-send">
			<ButtonGroup joined={canArchive} aria-label={msg.mail_compose_send_options()}>
				<Button
					variant="primary"
					size="sm"
					data-mutates
					busy={status === 'sending'}
					busyLabel={msg.mail_compose_sending()}
					aria-disabled={!canSend || status === 'sending'}
					onclick={runSend}
				>
					<Icon icon="sent" size={15} />{msg.mail_compose_send()}
				</Button>
				{#if canArchive}
					<DropdownMenu.Root
						bind:open={
							() => sendOpen,
							(next) => {
								if (next && !canSend) {
									showBlock();
									return;
								}
								sendOpen = next;
							}
						}
					>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									variant="primary"
									size="icon-sm"
									data-mutates
									tooltip={msg.mail_compose_send_options()}
									disabled={status === 'sending'}
									aria-disabled={!canSend || status === 'sending'}
								>
									<Icon icon="chevron-down" size={15} />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="start" side="top" portalProps={{ to: '.mail-app' }}>
							<DropdownMenu.Item onSelect={runSend}>
								<Icon icon="sent" size={16} />{msg.mail_compose_send()}
							</DropdownMenu.Item>
							<DropdownMenu.Item onSelect={sendAndArchive}>
								<Icon icon={faBoxArchive} size={16} />{msg.mail_compose_send_archive()}
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/if}
			</ButtonGroup>
		</div>
		<input
			bind:this={fileInput}
			type="file"
			multiple
			class="att-hidden-input"
			onchange={onFileInputChange}
		/>
		<Button variant="ghostDanger" size="sm" class="cf-end" onclick={discard}>
			<Icon icon={faTrashCan} size={16} />{msg.mail_compose_discard_draft()}
		</Button>
	</div>

	{#if status === 'sending'}
		<SendingVeil />
	{/if}
	{#if dragging}
		<div class="att-drop">{msg.mail_compose_drop()}</div>
	{/if}
</div>

{#if guards.length > 0}
	<SendGuardDialog {guards} onConfirm={confirmGuards} onCancel={cancelGuards} />
{/if}

{#if err && err.code === 'directory_verification_failed' && err.payload?.kind === 'directory'}
	<DirectoryFailModal
		inner={err.inner ?? 'unknown'}
		recipient={modalRecip}
		requestedAddress={err.payload.requestedAddress}
		statementAddress={err.payload.statementAddress}
		signedKeyFingerprint={err.payload.signedKeyFingerprint}
		servedKeyFingerprint={err.payload.servedKeyFingerprint}
		expectedSignerFingerprint={err.payload.expectedSignerFingerprint}
		actualSignerFingerprint={err.payload.actualSignerFingerprint}
		previousFingerprint={err.payload.previousFingerprint}
		currentFingerprint={err.payload.currentFingerprint}
		keyAlgorithm={err.payload.keyAlgorithm}
		servedKeyAlgorithm={err.payload.servedKeyAlgorithm}
		statementField={err.payload.statementField}
		seenVersion={err.payload.seenVersion}
		servedVersion={err.payload.servedVersion}
		onEditRecipient={editRecipient}
		onRetry={retrySend}
		onCancel={clearErr}
	/>
{/if}

{#if err && err.code === 'tofu' && err.payload?.kind === 'tofu'}
	<TofuModal
		recipient={modalRecip}
		previousFingerprint={err.payload.previousFingerprint}
		previousLastSeen={err.payload.previousLastSeen}
		previousFirstSeen={null}
		currentFingerprint={err.payload.currentFingerprint}
		shared={err.payload.shared}
		onSendAnyway={trustAndSend}
		onCancel={clearErr}
	/>
{/if}

{#if err && err.code === 'external_key_change' && err.payload?.kind === 'external-key-change'}
	<TofuModal
		recipient={{ name: '', email: err.payload.address }}
		previousFingerprint={err.payload.previousFingerprint}
		previousLastSeen={null}
		previousFirstSeen={err.payload.previousFirstSeen}
		currentFingerprint={err.payload.currentFingerprint}
		shared={false}
		onSendAnyway={acceptExternalAndSend}
		onCancel={clearErr}
	/>
{/if}

<style>
	.cwarn :global(.cwarn-btn),
	.cnote :global(.cwarn-btn) {
		flex: 0 0 auto;
		margin-left: auto;
	}
	.rf :global(.cf-end) {
		margin-left: auto;
	}
	@media (max-width: 860px) {
		.replybox.expanded .rt-acts :global(.rt-pane) {
			display: none;
		}
	}
</style>
