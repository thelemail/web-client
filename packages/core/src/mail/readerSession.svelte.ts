import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import { platform } from '$platform';
import { INDICATOR_DELAY_MS } from '$core/async/delayed.svelte';
import { accountSettings } from '$core/stores/accountSettings.svelte';
import { auth } from '$core/stores/auth.svelte';
import { mailbox } from '$core/stores/mailbox.svelte';
import { initialChips, type AttachmentChip } from './attachments';
import { loadMessageBody } from './bodySource';
import type { Message, ThreadEntry } from './data';
import { DecryptionError } from './decrypt';
import { hydrateThread, type HydratedThread } from './hydrateThread';
import type { MessagePreviewRecipient } from './preview';
import type { RenderResult } from './render';
import { focusIdOf, initialOpenIds } from './threadFold';

export const BODY_MAX_ATTEMPTS = 3;
export const BODY_RETRY_BASE_MS = 800;
export const THREAD_REFRESH_SETTLE_MS = 250;

export type ReaderPhase = 'opening' | 'waiting' | 'ready' | 'failed';
export type SenderCheck = 'none' | 'checking' | 'known' | 'unchecked';

type BodyState =
	| { status: 'loading'; step: 'fetching' | 'retrying' | 'decrypting' }
	| { status: 'ready'; render: RenderResult; attachments: AttachmentChip[] }
	| { status: 'failed'; reason: 'load' | 'decrypt' };

export interface LoadedThread {
	status: 'ready';
	entries: ThreadEntry[];
	focusId?: string;
	initialOpen: string[];
	source: HydratedThread;
	deliveredTo?: string;
	recipients?: MessagePreviewRecipient[];
}

type ThreadState = { status: 'loading' } | { status: 'failed' } | LoadedThread;

interface ReaderSessionOptions {
	message: () => Message | null;
	onMarkRead: (id: string) => void;
}

export class ReaderSession {
	readonly id: string;
	readonly failedEntries = new SvelteSet<string>();

	#options: ReaderSessionOptions;
	#body = $state.raw<BodyState>({ status: 'loading', step: 'fetching' });
	#thread = $state.raw<ThreadState>({ status: 'loading' });
	#slow = $state(false);
	#shown = $state(false);

	#bodyRun = 0;
	#threadRun = 0;
	#requested = new Set<string>();
	#timers = new Set<ReturnType<typeof setTimeout>>();
	#slowTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(id: string, options: ReaderSessionOptions) {
		this.id = id;
		this.#options = options;
	}

	readonly #message = $derived.by(() => {
		const message = this.#options.message();
		return message?.id === this.id ? message : null;
	});
	readonly #rootId = $derived.by(() => this.#message?.threadRootId ?? this.id);

	readonly body = $derived(this.#body.status === 'ready' ? this.#body : null);
	readonly failure = $derived(this.#body.status === 'failed' ? this.#body.reason : null);
	readonly thread = $derived(this.#thread.status === 'ready' ? this.#thread : null);
	readonly conversation = $derived(this.thread && this.thread.entries.length > 1 ? this.thread : null);
	readonly threadCount = $derived.by(
		() => this.thread?.entries.length ?? mailbox.threadSize(this.id)
	);

	readonly #threaded = $derived.by(
		() =>
			!!this.conversation ||
			Math.max(this.#message?.thread?.length ?? 0, mailbox.threadSize(this.id)) > 1
	);
	readonly threadPending = $derived(this.#threaded && this.#thread.status === 'loading');
	readonly threadFailed = $derived(this.#threaded && this.#thread.status === 'failed');

	readonly phase = $derived.by<ReaderPhase>(() => {
		if (this.conversation) return 'ready';
		if (!this.threadPending) {
			if (this.#body.status === 'failed') return 'failed';
			if (this.#shown) return 'ready';
		}
		return this.#slow ? 'waiting' : 'opening';
	});

	readonly trust = $derived(this.thread?.entries.find((e) => e.id === this.id)?.trust);
	readonly sender = $derived.by<SenderCheck>(() => {
		if (this.#message?.direction !== 'received') return 'none';
		const failed = this.#body.status === 'failed';
		if (!failed && (this.#body.status === 'loading' || this.#thread.status === 'loading')) {
			return 'checking';
		}
		if (this.trust) return 'known';
		return !failed && this.#thread.status === 'failed' ? 'unchecked' : 'none';
	});
	readonly step = $derived(this.#body.status === 'loading' ? this.#body.step : 'checking');

	get slow() {
		return this.#slow;
	}

	start(): () => void {
		let seen = untrack(() => mailbox.threadTick(this.#rootId));
		$effect(() => {
			const now = mailbox.threadTick(this.#rootId);
			if (now === seen) return;
			const timer = setTimeout(() => {
				seen = now;
				this.refresh();
			}, THREAD_REFRESH_SETTLE_MS);
			return () => clearTimeout(timer);
		});
		untrack(() => {
			this.#watch();
			void this.#loadBody();
			void this.#loadThread();
		});
		return () => this.#stop();
	}

	letterShown = () => {
		this.#shown = true;
	};

	refresh = () => {
		void this.#loadThread();
	};

	retryThread = () => {
		if (this.threadFailed) this.#shown = false;
		this.#thread = { status: 'loading' };
		this.#watch();
		void this.#loadThread();
	};

	retryBody = () => {
		this.#watch();
		void this.#loadBody();
		if (this.#thread.status === 'failed') this.retryThread();
	};

	loadEntry = (id: string) => {
		const thread = this.thread;
		if (!thread || this.#requested.has(id)) return;
		this.#requested.add(id);
		this.failedEntries.delete(id);
		void thread.source.load(id).then((full) => {
			const now = this.thread;
			if (now?.source !== thread.source) return;
			if (!full) {
				this.#requested.delete(id);
				this.failedEntries.add(id);
				return;
			}
			this.#thread = { ...now, entries: now.entries.map((e) => (e.id === id ? full : e)) };
		});
	};

	#stop() {
		this.#bodyRun++;
		this.#threadRun++;
		clearTimeout(this.#slowTimer);
		for (const timer of this.#timers) clearTimeout(timer);
		this.#timers.clear();
	}

	#later(run: () => void, ms: number) {
		const timer = setTimeout(() => {
			this.#timers.delete(timer);
			run();
		}, ms);
		this.#timers.add(timer);
	}

	#watch() {
		clearTimeout(this.#slowTimer);
		this.#slow = false;
		this.#slowTimer = setTimeout(() => (this.#slow = true), INDICATOR_DELAY_MS);
	}

	async #loadBody() {
		const run = ++this.#bodyRun;
		const current = () => run === this.#bodyRun;
		for (let attempt = 1; ; attempt++) {
			let fetched = false;
			this.#body = { status: 'loading', step: attempt > 1 ? 'retrying' : 'fetching' };
			try {
				const accountId = auth.accountId;
				if (!accountId) throw new DecryptionError('locked');
				const { detail, render } = await loadMessageBody(accountId, this.id, {
					stripTracking: accountSettings.privacy.stripTrackingParams,
					onFetched: () => {
						fetched = true;
						if (current()) this.#body = { status: 'loading', step: 'decrypting' };
					}
				});
				if (!current()) return;
				this.#body = { status: 'ready', render, attachments: initialChips(detail.attachments ?? []) };
				return;
			} catch (err) {
				platform.reportError?.('body', err);
				if (!current()) return;
				if (attempt >= BODY_MAX_ATTEMPTS) {
					const reason = fetched || err instanceof DecryptionError ? 'decrypt' : 'load';
					this.#body = { status: 'failed', reason };
					return;
				}
			}
			this.#body = { status: 'loading', step: 'retrying' };
			await new Promise<void>((next) => this.#later(next, BODY_RETRY_BASE_MS * 2 ** (attempt - 1)));
			if (!current()) return;
			if (this.#thread.status === 'failed') this.retryThread();
		}
	}

	async #loadThread() {
		const run = ++this.#threadRun;
		const current = () => run === this.#threadRun;
		const kept = new Map(
			(this.thread?.entries ?? []).filter((e) => e.loaded && e.id).map((e) => [e.id!, e] as const)
		);
		try {
			const source = await hydrateThread(this.id);
			if (!current()) return;
			if (!source) {
				this.#thread = { status: 'failed' };
				return;
			}
			const focusId = focusIdOf(source.entries, this.id);
			const initialOpen = initialOpenIds(source.entries, focusId);
			const loaded = new Map(kept);
			if (kept.size === 0) {
				const full = await Promise.all(initialOpen.map((id) => source.load(id)));
				if (!current()) return;
				for (const e of full) if (e?.id) loaded.set(e.id, e);
			}
			const entries = source.entries.map((e) => (e.id && loaded.get(e.id)) || e);
			const seed = entries.find((e) => e.id === this.id) ?? entries[entries.length - 1];
			this.#requested = new Set(kept.size === 0 ? loaded.keys() : []);
			this.#thread = {
				status: 'ready',
				entries,
				focusId,
				initialOpen,
				source,
				deliveredTo: seed?.deliveredTo,
				recipients: seed?.recipients
			};
			for (const id of kept.keys()) this.loadEntry(id);
			mailbox.noteThreadSize(this.#rootId, entries.length);
			this.#markOthersRead(entries);
		} catch (err) {
			console.warn('Thread hydration failed', err);
			if (current() && this.#thread.status !== 'ready') this.#thread = { status: 'failed' };
		}
	}

	#markOthersRead(entries: ThreadEntry[]) {
		const delay = accountSettings.markReadDelayMs;
		if (delay === null) return;
		for (const { id, me } of entries) {
			if (!id || id === this.id || me || !mailbox.findMessage(id)?.unread) continue;
			this.#later(() => {
				if (mailbox.findMessage(id)?.unread) this.#options.onMarkRead(id);
			}, delay);
		}
	}
}
