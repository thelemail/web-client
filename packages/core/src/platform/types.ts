export type TransportKind = 'api' | 'submission';

export type Transport = (
	url: string,
	init: RequestInit,
	kind: TransportKind
) => Promise<Response>;

export interface EventSourceLike {
	close(): void;
	onopen: ((ev: Event) => void) | null;
	onerror: ((ev: Event) => void) | null;
	onmessage: ((ev: MessageEvent) => void) | null;
}

export interface KeystoreChannel<B = unknown> {
	call<T>(cmd: string, args?: unknown, timeoutMs?: number): Promise<T>;
	subscribe(cb: (b: B) => void): () => void;
}

export interface SearchHit {
	id: string;
	subject: string;
	senderDisplay: string;
	senderAddress: string;
	snippet: string;
	excerpt: string;
	storedAt: string;
	mailboxState: string;
	folderId?: string | null;
	direction?: 'sent' | 'received';
	read: boolean;
	starred: boolean;
	attachmentCount: number;
	threadRootId: string | null;
}

export interface MirrorRow {
	id: string;
	direction: 'sent' | 'received';
	mailboxState: string;
	subject: string;
	senderDisplay: string;
	senderAddress: string;
	recipientsJson: string;
	snippet: string;
	displayDate: string;
	storedAt: string;
	read: boolean;
	starred: boolean;
	attachmentCount: number;
	threadRootId: string | null;
	folderId: string | null;
	returnsToArchive: boolean;
	labelsJson: string;
	attestedSenderAddress: string | null;
}

export interface MirrorAttachment {
	id: string;
	ordinal: number;
	filename: string;
	contentType: string;
	disposition: string;
	contentId: string | null;
	plaintextSize: number;
	isInline: boolean;
}

export interface MirrorMessage {
	id: string;
	direction: 'sent' | 'received';
	source: string;
	mailboxState: string;
	storedAt: string;
	read: boolean;
	starred: boolean;
	threadRootId: string | null;
	folderId: string | null;
	returnsToArchive: boolean;
	externalMessageId: string | null;
	inReplyTo: string | null;
	labelsJson: string;
	signatureStatus: string | null;
	signerKeyFingerprint: string | null;
	signerDelegationId: string | null;
	encrypted: boolean;
	attestedSenderAddress: string | null;
	subject: string;
	senderDisplay: string;
	senderAddress: string;
	recipientsJson: string;
	replyToJson?: string;
	deliveredTo?: string;
	snippet: string;
	displayDate: string;
	attachmentCount: number;
	mime: string | null;
	attachments: MirrorAttachment[];
}

export interface LocalMirror {
	open(accountId: string): Promise<void>;
	close(accountId: string): Promise<void>;
	startSync(accountId: string, accessToken: string): Promise<void>;
	setToken(accountId: string, accessToken: string): Promise<void>;
	stopWatch(accountId: string): Promise<void>;
	search(accountId: string, query: string, limit?: number): Promise<SearchHit[]>;
	list(
		accountId: string,
		mailbox: string,
		direction?: string,
		limit?: number,
		folderId?: string
	): Promise<MirrorRow[]>;
	message(accountId: string, messageId: string): Promise<MirrorMessage | null>;
	thread(accountId: string, messageId: string): Promise<MirrorMessage[]>;
	scope(accountId: string): Promise<string | null>;
	setScope(accountId: string, dateFloor: string | null): Promise<void>;
	onChanged?(cb: (accountId: string) => void): () => void;
	onTokenExpired?(cb: (accountId: string) => void): () => void;
}

export interface NotificationStatus {
	supported: boolean;
	bundled: boolean;
	translocated: boolean;
	bundlePath: string | null;
	authorization: string;
	alerts: boolean;
	sound: boolean;
	lastError: string | null;
}

export interface NotificationTarget {
	accountId: string;
	messageId: string;
}

export interface NativeNotifications {
	status(): Promise<NotificationStatus>;
	takeOpened(): Promise<NotificationTarget | null>;
	onStatus(cb: (status: NotificationStatus) => void): () => void;
	onOpened(cb: (target: NotificationTarget) => void): () => void;
}

export interface AvailableUpdate {
	version: string;
	notes: string | null;
	publishedAt: string | null;
	releaseUrl: string;
}

export type UpdateBlock = 'translocated' | 'read-only' | 'unbundled';

export interface UpdateStatus {
	currentVersion: string;
	available: AvailableUpdate | null;
	snoozed: boolean;
	lastCheck: number | null;
	lastFailure: string | null;
	installing: boolean;
	blocked: UpdateBlock | null;
	releasesUrl: string;
}

export interface UpdateProgress {
	downloaded: number;
	total: number | null;
	phase: 'download' | 'verify' | 'restart';
}

export interface NativeUpdates {
	status(): Promise<UpdateStatus>;
	check(): Promise<AvailableUpdate | null>;
	snooze(version: string): Promise<void>;
	install(version: string): Promise<void>;
	onAvailable(cb: (update: AvailableUpdate) => void): () => void;
	onProgress(cb: (progress: UpdateProgress) => void): () => void;
}

export type BillingMode = 'native' | 'handoff';

export interface NativeSession {
	persist(accountId: string): Promise<boolean>;
	restore(accountId: string): Promise<boolean>;
	forget(accountId: string): Promise<void>;
}

export interface BlobPutOptions {
	signal?: AbortSignal;
	onProgress?: (fraction: number) => void;
}

export interface LocaleStore {
	saved(): string | null;
	save(locale: string | null): void;
	preferred(): Promise<readonly string[]>;
	applied?(locale: string): void;
}

export interface VaultDeviceKeys {
	create(accountId: string): Promise<void>;
	deriveWrapKey(accountId: string, serverHalf: string): Promise<ArrayBuffer | null>;
	remove(accountId: string): Promise<void>;
	removeAll(): Promise<void>;
	prune(keep: ReadonlySet<string>): Promise<void>;
}

export interface Platform {
	reportError?: (kind: string, err: unknown) => void;
	interceptFrameLinks?: boolean;
	writeFrameDoc?: boolean;
	session?: NativeSession;
	notifications?: NativeNotifications;
	updates?: NativeUpdates;
	billing: BillingMode;
	locale: LocaleStore;
	mirror?: LocalMirror;
	keystoreChannel?: KeystoreChannel;
	spawnKeystore?: () => SharedWorker;
	spawnDpop?: () => Worker;
	vaultDeviceKeys?: VaultDeviceKeys;
	transport?: Transport;
	openEventSource?: (url: string, accountId: string) => EventSourceLike;
	blobPut: (
		url: string,
		body: Blob,
		headers?: Record<string, string>,
		opts?: BlobPutOptions
	) => Promise<Response>;
	submissionUpload: (
		url: string,
		body: Blob,
		headers: Record<string, string>,
		opts?: BlobPutOptions
	) => Promise<Response>;
	returnOrigin: () => string;
	openExternal: (url: string) => void;
	openLink: (url: string) => void;
	saveBlob: (blob: Blob, filename: string) => Promise<void>;
}
