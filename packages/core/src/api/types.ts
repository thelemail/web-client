import type { SigningDelegation } from './delegations';
import type { PlanCode } from './billing';

export type ErrorCode =
	| 'invalid_request'
	| 'invalid_message'
	| 'intent_not_found'
	| 'scanner_unavailable'
	| 'payload_too_large'
	| 'invalid_credentials'
	| 'invalid_dpop_proof'
	| 'use_dpop_nonce'
	| 'rate_limited'
	| 'server_busy'
	| 'unsupported_parameters'
	| 'forbidden'
	| 'not_found'
	| 'conflict'
	| 'payment_required'
	| 'internal_error'
	| 'service_unavailable'
	| 'account_pending_deletion'
	| 'workspace_transfer_required'
	| 'read_only'
	| 'account_suspended'
	| 'upgrade_required'
	| 'client_update_required'
	| 'content_rejected'
	| 'migration_conflict'
	| 'stale_revision'
	| 'shared_alias_key_stale'
	| 'account_key_stale'
	| 'crypto_generation_stale'
	| 'crypto_profile_stopped'
	| 'key_rotation_unavailable'
	| 'key_transition_invalid'
	| 'invitee_not_found'
	| 'invitee_plan_conflict'
	| 'invitee_store_billed'
	| 'invitee_already_in_family'
	| 'invitee_has_custom_domain'
	| 'invitee_domain_not_shared'
	| 'family_full'
	| 'invite_not_acceptable'
	| 'confirmation_link_expired'
	| 'confirmation_link_invalid'
	| 'forwarding_source_unavailable'
	| 'sender_address_suspended'
	| 'sending_not_verified'
	| 'domain_paused'
	| 'domain_check_running'
	| 'domain_stage_verified'
	| 'domain_stage_locked'
	| 'proof_required'
	| 'proof_invalid'
	| 'proof_expired'
	| 'proof_reused'
	| 'step_up_required'
	| 'reauthentication_required'
	| 'unsubscribe_tag_invalid'
	| 'unsubscribe_tag_expired'
	| 'unsubscribe_rejected'
	| 'unsubscribe_unreachable'
	| 'auth_origin_unavailable'
	| 'handoff_account_mismatch'
	| 'step_up_grant_required'
	| 'crypto_head_pending'
	| 'source_barrier_pending'
	| 'source_snapshot_expired'
	| 'source_cursor_expired'
	| 'search_sync_disabled'
	| 'search_generation_changed'
	| 'search_product_epoch_stale'
	| 'search_generation_used'
	| 'search_generation_exists'
	| 'search_capacity_exceeded'
	| 'search_artifact_size'
	| 'search_artifact_mismatch'
	| 'external_key_unusable';

export type MessageDirection = 'sent' | 'received';
export type MessageSource = 'internal' | 'inbound_external' | 'outbound_external';
export type MailboxState = 'inbox' | 'archive' | 'folder' | 'trash' | 'spam' | 'snoozed';

export interface CollectionUnread {
	direct: number;
	subtree: number;
}

export interface MailboxCounts {
	inbox: number;
	starred: number;
	spam: number;
	snoozed: number;
	drafts: number;
	folders: Record<string, CollectionUnread>;
	labels: Record<string, CollectionUnread>;
}

export interface MessageState {
	id: string;
	mailboxState: MailboxState;
	folderId?: string | null;
	returnsToArchive: boolean;
	starred: boolean;
	starredAt?: string | null;
	read: boolean;
	readAt?: string | null;
	snoozedUntil?: string | null;
}

export interface SnoozeRequest {
	until: string;
}

export type RsvpStatus = 'accepted' | 'tentative' | 'declined';

export type SortOrder = 'newest' | 'oldest';

export interface AttestedSender {
	address: string;
}

export interface MessageListItem {
	id: string;
	ownerAccountId: string;
	direction: MessageDirection;
	source: MessageSource;
	storedAt: string;
	bodySizeBytes: number;
	attachmentCount: number;
	totalAttachmentBytes: number;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	encrypted?: boolean;
	signatureStatus?: SignatureStatus;
	signerKeyFingerprint?: string;
	signerDelegationId?: string;
	sentViaAliasId?: string;
	sentByAccountId?: string;
	attestedSender?: AttestedSender;
	schemaVersion: number;
	mailboxState: MailboxState;
	starred: boolean;
	starredAt?: string | null;
	read: boolean;
	readAt?: string | null;
	snoozedUntil?: string | null;
	threadRootId?: string | null;
	rsvpStatus?: RsvpStatus | null;
	threadCount?: number | null;
	folderId?: string;
	returnsToArchive: boolean;
	labelIds?: string[];
}

export interface MessageListResponse {
	items: MessageListItem[];
	nextCursor?: string | null;
}

export interface MessageChange {
	id: string;
	updatedAt: string;
	deleted: boolean;
	message?: MessageListItem;
}

export interface MessageChangesResponse {
	changes: MessageChange[];
	nextCursor: string;
	hasMore: boolean;
	resyncRequired: boolean;
	watermark: string;
}

export interface BlobPointer {
	path: string;
	sizeBytes: number;
	sha256?: string;
	keyFingerprint?: string;
}

export type MessageBodyFetchStatus = 'ready' | 'gone' | 'deferred' | 'single';

export interface MessageBodyFetchItem {
	id: string;
	status: MessageBodyFetchStatus;
	body?: BlobPointer;
}

export type SearchSourceKind = 'message' | 'draft' | 'scheduled' | 'collection' | 'alias';
export type SearchSourceState = 'live' | 'held' | 'deleted';
export type SearchSourceChange = 'created' | 'held' | 'activated' | 'content' | 'metadata' | 'deleted' | 'invalidated';
export type SearchSourceRelation = 'owner' | 'member' | 'grantee' | 'revoked';
export type SearchDescriptorStatus = 'ready' | 'newer_revision' | 'deleted' | 'inaccessible' | 'held' | 'unavailable';

export interface SearchSourceKey {
	kind: SearchSourceKind;
	sourceId: string;
}

export interface SearchSourceBarrier {
	throughSeq: number;
	minRetainedSeq: number;
	serverTime: string;
}

export interface SearchMessageAttachment {
	id: string;
	ordinal: number;
	inline: boolean;
	blob: BlobPointer;
}

export interface SearchMessageDescriptor {
	direction: MessageDirection;
	mailboxState: MailboxState;
	read: boolean;
	starred: boolean;
	folderId?: string;
	labelIds: string[];
	threadRootId?: string;
	storedAt: string;
	scheduledAt?: string;
	snoozedUntil?: string;
	encrypted: boolean;
	schemaVersion: number;
	sentViaAliasId?: string;
	receivedViaAliasId?: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	body: BlobPointer;
	attachmentsInBody: boolean;
	attachments: SearchMessageAttachment[];
}

export interface SearchDraftDescriptor {
	schemaVersion: number;
	replyToMessageId?: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	body: BlobPointer;
	attachmentsBundle?: BlobPointer;
}

export interface SearchScheduledDescriptor {
	status: 'pending' | 'releasing' | 'failed';
	scheduledAt: string;
	senderCopyMessageId?: string;
	encryptedPreview?: string;
	previewKeyFingerprint?: string;
}

export interface SearchCollectionDescriptor {
	kind: MailCollectionKind;
	parentId?: string;
	position: number;
	rev: number;
	sealedMeta: string;
	metaKeyFingerprint: string;
	metaSchemaVersion: number;
}

export interface SearchAliasGrant {
	keyVersion: number;
	aliasKeyFingerprint: string;
	memberKeyFingerprint: string;
}

export interface SearchAliasDescriptor {
	keyEpoch: number;
	grants: SearchAliasGrant[];
}

export interface SearchSourceDescriptor extends SearchSourceKey {
	createdSeq: number;
	sourceRevision: number;
	contentRevision: number;
	metadataRevision: number;
	state: SearchSourceState;
	relation: SearchSourceRelation;
	message?: SearchMessageDescriptor;
	draft?: SearchDraftDescriptor;
	scheduled?: SearchScheduledDescriptor;
	collection?: SearchCollectionDescriptor;
	alias?: SearchAliasDescriptor;
}

export interface SearchSourceSnapshotPage {
	c0: number;
	items: SearchSourceDescriptor[];
	nextCursor?: string;
	expiresAt: string;
}

export interface SearchSourceChangeEntry {
	seq: number;
	kind: SearchSourceKind;
	sourceId?: string;
	change: SearchSourceChange;
	contentRevision: number;
	metadataRevision: number;
}

export interface SearchSourceChangesPage {
	afterSeq: number;
	throughSeq: number;
	entries: SearchSourceChangeEntry[];
	nextAfterSeq: number;
	complete: boolean;
}

export interface SearchSourceDescriptorRequestItem extends SearchSourceKey {
	revision?: number;
}

export interface SearchSourceDescriptorResult extends SearchSourceKey {
	status: SearchDescriptorStatus;
	descriptor?: SearchSourceDescriptor;
}

export interface SearchSourceDescriptorResponse {
	results: SearchSourceDescriptorResult[];
	deferred: SearchSourceKey[];
}

export type SearchArtifactKind = 'document' | 'vectors';
export type SearchArtifactSourceKind = 'message' | 'draft' | 'scheduled';

export interface SearchSyncLimits {
	maxBytes: number;
	maxObjects: number;
	batchItems: number;
	batchBytes: number;
	minArtifactBytes: number;
	maxArtifactBytes: number;
	pageSize: number;
}

export interface SearchGeneration {
	generationId: string;
	productKeyEpoch: number;
	bundle: string;
	createdAt: string;
}

export interface SearchSyncState {
	enabled: boolean;
	policyRevision: number;
	usedBytes: number;
	usedObjects: number;
	generation?: SearchGeneration;
	limits: SearchSyncLimits;
	defaultOn: boolean;
}

export type SearchDeviceClass = 'browser' | 'desktop' | 'mobile';

export type SearchClaimKind = SearchArtifactKind | 'ocr';

export interface SearchClaimItem {
	kind: SearchClaimKind;
	sourceKind: SearchArtifactSourceKind;
	sourceId: string;
	contentRevision: number;
}

export interface SearchClaimBatch {
	claimId: string;
	expiresAt: string;
	items: SearchClaimItem[];
}

export interface SearchClaimRenewal {
	claimId: string;
	expiresAt: string;
	renewed: number;
}

export type SearchClaimReport = SearchClaimItem & ({ outcome: 'released' } | { outcome: 'done' } | { outcome: 'failed'; reason: string });

export interface SearchClaimFailure extends SearchClaimItem {
	reason: string;
}

export interface SearchClaimFailurePage {
	items: SearchClaimFailure[];
	next?: string;
}

export interface SearchArtifactKey {
	kind: SearchArtifactKind;
	sourceKind: SearchArtifactSourceKind;
	sourceId: string;
	contentRevision: number;
	componentEpoch: number;
}

export interface SearchArtifactUploadItem extends SearchArtifactKey {
	extractionRevision: number;
	length: number;
	sha256: string;
}

export type SearchArtifactUploadStatus = 'stored' | 'exists' | 'superseded' | 'inaccessible' | 'stale_revision';

export interface SearchArtifactUploadResult extends SearchArtifactKey {
	extractionRevision: number;
	status: SearchArtifactUploadStatus;
	seq?: number;
}

export interface SearchArtifactUploadResponse {
	results: SearchArtifactUploadResult[];
}

export interface SearchArtifactInfo extends SearchArtifactKey {
	extractionRevision: number;
	length: number;
	sha256: string;
	seq: number;
}

export interface SearchArtifactPage {
	items: SearchArtifactInfo[];
	throughSeq: number;
	complete: boolean;
}

export type SearchArtifactFetchStatus = 'ready' | 'gone' | 'deferred';

export interface SearchArtifactFetchItem extends SearchArtifactKey {
	status: SearchArtifactFetchStatus;
	extractionRevision?: number;
	length?: number;
	sha256?: string;
	seq?: number;
}

export interface AttachmentDetail {
	id: string;
	ordinal: number;
	pointer: BlobPointer;
	isInline: boolean;
}

export interface MessageDetail {
	id: string;
	ownerAccountId: string;
	direction: MessageDirection;
	source: MessageSource;
	storedAt: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	encrypted?: boolean;
	signatureStatus?: SignatureStatus;
	signerKeyFingerprint?: string;
	signerDelegationId?: string;
	sentViaAliasId?: string;
	sentByAccountId?: string;
	attestedSender?: AttestedSender;
	schemaVersion: number;
	body: BlobPointer;
	attachments: AttachmentDetail[];
	mailboxState: MailboxState;
	starred: boolean;
	starredAt?: string | null;
	read: boolean;
	readAt?: string | null;
	snoozedUntil?: string | null;
	externalMessageId?: string | null;
	inReplyTo?: string | null;
	references?: string[];
	threadRootId?: string | null;
	threadCount?: number | null;
	rsvpStatus?: RsvpStatus | null;
	rsvpEventUid?: string | null;
	folderId?: string;
	returnsToArchive: boolean;
	labelIds?: string[];
}

export interface ReplyPresenceEntry {
	aliasId: string;
	accountId: string;
	since: string;
	expiresAt: string;
}

export interface ReplyPresenceResponse {
	replying: ReplyPresenceEntry[];
}

export interface ReplyPresenceStarted {
	ttlSeconds: number;
}

export interface MoveMessageRequest {
	folderId: string;
}

export type BatchMoveDestination = 'inbox' | 'archive' | 'folder';

export interface BatchMoveMessagesRequest {
	messageIds: string[];
	destination: BatchMoveDestination;
	folderId?: string;
}

export interface BatchLabelMessagesRequest {
	messageIds: string[];
	add?: string[];
	remove?: string[];
}

export type BatchOutcome = 'ok' | 'not_found' | 'too_many_labels';

export interface BatchMessageResult {
	messageId: string;
	outcome: BatchOutcome;
	state?: MessageState;
	labelIds?: string[];
}

export interface BatchMessageResponse {
	results: BatchMessageResult[];
}

export type MailSelectorUnit = 'messages' | 'threads';

export interface MailSelector {
	unit: MailSelectorUnit;
	mailbox?: BatchMoveDestination;
	folderId?: string;
	labelIds?: string[];
	descendants?: boolean;
	starred?: boolean;
	unread?: boolean;
	hasAttachments?: boolean;
	asOf?: string;
}

export interface MailSelectionCount {
	units: number;
	messages: number;
	labelCounts: Record<string, number>;
	asOf: string;
}

export interface MoveMailSelectionRequest {
	selector: MailSelector;
	cursor?: string;
	destination: BatchMoveDestination;
	folderId?: string;
}

export interface LabelMailSelectionRequest {
	selector: MailSelector;
	cursor?: string;
	add?: string[];
	remove?: string[];
}

export interface MailSelectionProgress {
	units: number;
	messages: number;
	failures: BatchMessageResult[];
	nextCursor?: string | null;
}

export type MailCollectionKind = 'folder' | 'label';

export interface MailCollectionRecord {
	id: string;
	kind: MailCollectionKind;
	parentId?: string | null;
	position: number;
	sealedMeta: string;
	metaKeyFingerprint: string;
	metaSchemaVersion: number;
	rev: number;
	deleted: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface MailCollectionListResponse {
	collections: MailCollectionRecord[];
}

export interface CreateMailCollectionRequest {
	kind: MailCollectionKind;
	parentId?: string | null;
	position: number;
	sealedMeta: string;
	metaKeyFingerprint: string;
	metaSchemaVersion: number;
}

export interface MailCollectionMeta {
	sealedMeta: string;
	metaKeyFingerprint: string;
	metaSchemaVersion: number;
}

export interface UpdateMailCollectionRequest {
	meta?: MailCollectionMeta;
	parent?: { id: string | null };
	position?: number;
	baseRev: number;
}

export interface ReorderMailCollectionsRequest {
	kind: MailCollectionKind;
	parentId: string | null;
	items: { id: string; baseRev: number }[];
}

export type FolderDestination = 'inbox' | 'archive' | 'folder';

export type MessageReportKind = 'spam' | 'phishing';

export interface ReportMessageRequest {
	kind: MessageReportKind;
	headers?: string;
	senderAddress?: string;
}

export interface UnsubscribeMessageRequest {
	url: string;
	tag: string;
}

export interface BlockedSender {
	id: string;
	createdAt: string;
	needsReindex?: boolean;
	sealedLabel?: string | null;
}

export interface BlockedSenderListResponse {
	blockedSenders: BlockedSender[];
}

export interface AddBlockedSenderRequest {
	address: string;
	sealedLabel?: string | null;
}

export interface ThreadResponse {
	threadRootId: string;
	items: MessageDetail[];
}

export interface ThreadListItem {
	threadKey: string;
	latest: MessageListItem;
	messageCount: number;
	unreadCount: number;
	hasAttachments: boolean;
	starred: boolean;
	labelCounts: Record<string, number>;
}

export interface ThreadListResponse {
	items: ThreadListItem[];
	nextCursor?: string | null;
}

export interface RsvpRequest {
	status: RsvpStatus;
	eventUid: string;
}

export type SendSource = 'internal';

export interface AttachmentDescriptor {
	ordinal: number;
	objectKey: string;
	ciphertextSizeBytes: number;
	ciphertextSha256: string;
	keyFingerprint: string;
}

export type AttachmentUploadSlotRole = 'sender' | 'recipient';

export interface AttachmentUploadSlotRequest {
	slotId: string;
	role: AttachmentUploadSlotRole;
	recipientAccountId?: string;
	ordinal: number;
	ciphertextSizeBytes: number;
	ciphertextSha256: string;
	keyFingerprint: string;
}

export interface AttachmentUploadGrant {
	slotId: string;
	objectKey: string;
	putPath: string;
	expiresAt: string;
}

export interface AttachmentUploadUrlsRequest {
	slots: AttachmentUploadSlotRequest[];
}

export interface AttachmentUploadUrlsResponse {
	slots: AttachmentUploadGrant[];
}

export interface SendEnvelope {
	encryptedPreview: string;
	previewKeyFingerprint: string;
	encryptedBody: string;
	bodyKeyFingerprint: string;
	bodySha256: string;
	bodySizeBytes: number;
	attachments: AttachmentDescriptor[];
}

export type DraftAttachmentsAction = 'keep' | 'replace' | 'clear';

export interface DraftAttachmentsChange {
	action: DraftAttachmentsAction;
	uploadId?: string;
	count?: number;
}

export interface DraftRequest {
	schemaVersion: number;
	sealed: SendEnvelope;
	attachments?: DraftAttachmentsChange;
}

export interface DraftAttachmentUploadRequest {
	ciphertextSizeBytes: number;
	ciphertextSha256: string;
	keyFingerprint: string;
}

export interface DraftAttachmentUploadGrant {
	uploadId: string;
	putPath: string;
	expiresAt: string;
}

export interface DraftSummary {
	id: string;
	updatedAt: string;
	attachmentCount: number;
}

export interface DraftListItem {
	id: string;
	updatedAt: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	attachmentCount: number;
	schemaVersion: number;
}

export interface DraftListResponse {
	items: DraftListItem[];
	nextCursor?: string | null;
}

export interface DraftDetail {
	id: string;
	updatedAt: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
	schemaVersion: number;
	body: BlobPointer;
	attachmentsBundle?: BlobPointer;
}

export interface SendRecipient {
	accountId: string;
	envelope: SendEnvelope;
	address?: string;
}

export interface InternalSendRequest {
	idempotencyKey: string;
	schemaVersion: number;
	source: SendSource;
	sent: SendEnvelope;
	recipients: SendRecipient[];
	externalMessageId?: string;
	inReplyToMessageId?: string;
	inReplyToHeader?: string;
	references?: string[];
	scheduledAt?: string;
	forwardCopies?: ForwardCopy[];
	forwardReplyTo?: string;
	from?: string;
}

export interface ForwardCopy {
	readDelegationId: string;
	recipientAccountId: string;
	encryptedMessage: string;
}

export interface InternalSendResponse {
	messageId: string;
	storedAt: string;
	scheduledAt?: string | null;
	scheduledSendId?: string | null;
}

export type ScheduledSendKind = 'internal' | 'external';
export type ScheduledSendStatus = 'pending' | 'releasing' | 'cancelled' | 'released' | 'failed';

export interface ScheduledSend {
	id: string;
	kind: ScheduledSendKind;
	status: ScheduledSendStatus;
	scheduledAt: string;
	createdAt: string;
	encryptedPreview: string;
	previewKeyFingerprint?: string;
}

export interface ScheduledSendListResponse {
	items: ScheduledSend[];
	nextCursor?: string | null;
}

export interface ImportAttachmentDescriptor {
	ordinal: number;
	objectKey: string;
	ciphertextSizeBytes: number;
	ciphertextSha256: string;
	keyFingerprint: string;
	isInline: boolean;
	contentIdHash?: string;
}

export interface ClientImportEnvelope {
	encryptedPreview: string;
	previewKeyFingerprint: string;
	bodyObjectKey: string;
	bodyKeyFingerprint: string;
	bodySha256: string;
	bodySizeBytes: number;
}

export interface FetchImagesRequest {
	urls: string[];
}

export interface FetchedImage {
	url: string;
	contentType: string;
	dataBase64: string;
}

export interface FetchImagesResponse {
	images: FetchedImage[];
}

export interface ResolveBimiRequest {
	domains: string[];
}

export interface ResolveBimiResponse {
	eligible: string[];
}

export interface ClientInboundImportRequest {
	schemaVersion: number;
	storedAt: string;
	externalMessageId?: string;
	contentHash: string;
	inReplyToHeader?: string;
	references?: string[];
	sent: ClientImportEnvelope;
	attachments: ImportAttachmentDescriptor[];
}

export interface ClientInboundImportResponse {
	messageId: string;
	storedAt: string;
	existing: boolean;
}

export interface EncryptedCopy {
	encryptedBody: string;
	addresses: string[];
}

export interface RecipientParty {
	name?: string;
	address: string;
}

export interface SubmitMessageRequest {
	idempotencyKey: string;
	schemaVersion: number;
	from?: string;
	to: RecipientParty[];
	cc?: RecipientParty[];
	bcc?: RecipientParty[];
	subject: string;
	replyTo?: string;
	inReplyToHeader?: string;
	references?: string[];
	sent?: SendEnvelope;
	sentMessageId?: string;
	encryptedCopies?: EncryptedCopy[];
	scheduledAt?: string;
}

export type SubmitRecipientStatus = 'encrypted' | 'downgraded' | 'blocked';

export interface SubmitMessageResponse {
	messageId: string;
	enqueuedAt: string;
	recipients?: { address: string; status: SubmitRecipientStatus }[];
	scheduledAt?: string | null;
	scheduledSendId?: string | null;
}

export interface IntentMailbox {
	name?: string;
	address: string;
}

export interface SubmissionIntent {
	intentId: string;
	uploadUrl: string;
	messageId: string;
	messageIdHeader: string;
	date: string;
	from: IntentMailbox;
	to: IntentMailbox[];
	cc?: IntentMailbox[];
	replyTo?: string;
	inReplyTo?: string;
	references?: string[];
	scheduledAt?: string;
	expiresAt: string;
	maxMessageBytes: number;
	recipients: { address: string; status: SubmitRecipientStatus }[];
}

export type SubmitOutcome =
	| { kind: 'accepted'; response: SubmitMessageResponse }
	| { kind: 'intent'; intent: SubmissionIntent };

export type SignatureStatus = 'unsigned' | 'verified' | 'unverified' | 'unknown_key' | 'weak_key' | 'encrypted';

export interface ExternalKeyTrust {
	address: string;
	fingerprint: string;
	algorithm: string;
	armoredKey: string;
	source: 'wkd' | 'keyserver' | 'manual';
	status: 'pinned' | 'changed' | 'unverified';
	firstSeenAt: string;
	previousFingerprint?: string;
	previousFirstSeenAt?: string;
}

export interface ApiError {
	code: ErrorCode;
	message: string;
	requestId?: string;
	retryAfterSeconds?: number;
	minRetainedSeq?: number;
	committedSeq?: number;
	generation?: SearchGeneration;
}

export interface ErrorEnvelope {
	error: ApiError;
}

export interface ModulusResponse {
	modulus: string;
}

export interface ProofChallenge {
	parameters: {
		algorithm: string;
		nonce: string;
		salt: string;
		cost: number;
		keyLength: number;
		keyPrefix: string;
		expiresAt: number;
		data: Record<string, string>;
	};
	signature: string;
}

export interface RegistrationInitRequest {
	email: string;
	registrationRequest: string;
	proof: string;
}

export interface RegistrationInitResponse {
	registrationId: string;
	accountId: string;
	registrationResponse: string;
	ttlSeconds: number;
}

export interface RegisterRequest {
	email: string;
	fullName: string;
	registrationId: string;
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
	publicKey: string;
	encryptedPrivateKey: string;
	plan?: PlanCode;
	source?: string;
}

export interface RegisterResponse {
	status: 'accepted';
}

export interface OpaqueKsfInfo {
	name: string;
	timeCost: number;
	memoryKib: number;
	threads: number;
	salt: string;
	outputLength: number;
}

export interface OpaqueParametersResponse {
	opaqueParamsVersion: number;
	oprf: string;
	ake: string;
	kdf: string;
	mac: string;
	hash: string;
	ksf: OpaqueKsfInfo;
	keyFingerprint: string;
}

export interface LoginInitRequest {
	email: string;
	ke1?: string;
}

export interface LoginInitResponse {
	challengeId: string;
	challengeTtlSeconds: number;
	salt?: string;
	serverPublicEphemeral?: string;
	modulus?: string;
	kdfParamsVersion?: number;
	srpParamsVersion?: number;
	accountId?: string;
	ke2?: string;
	proofChallenge?: ProofChallenge;
}

export interface LoginCompleteRequest {
	challengeId: string;
	clientPublicEphemeral?: string;
	clientProof?: string;
	ke3?: string;
	enrollPersistentSession?: boolean;
	proof?: string;
}

export type TwoFactorMethod = 'totp' | 'webauthn' | 'backupCode';

export interface TwoFactorPending {
	pendingToken: string;
	expiresInSeconds: number;
	methods: TwoFactorMethod[];
}

export type TokenType = 'DPoP' | 'Bearer';

export interface LoginSessionGrant {
	accessToken: string;
	tokenType: TokenType;
	expiresInSeconds: number;
	accountId: string;
	csrfToken?: string;
	encryptedPrivateKey: string;
	keySalt?: string;
	kdfParamsVersion?: number;
	wrappedMasterKey?: string;
	masterKeyId?: string;
	opaqueParamsVersion?: number;
	serverHalf?: string;
	migrationStageGrant?: string;
	migrationStageGrantTtlSeconds?: number;
	migrationFinalizeGrant?: string;
	migrationFinalizeGrantTtlSeconds?: number;
	staged?: boolean;
}

export interface RecoveryGrant {
	accountId?: string;
	encryptedPrivateKey: string;
	keySalt?: string;
	kdfParamsVersion?: number;
	wrappedMasterKey?: string;
	opaqueParamsVersion?: number;
	authScheme?: 'srp_v1' | 'opaque_v1';
	resetToken: string;
	resetTokenExpiresInSeconds: number;
}

export interface PasswordChangeGrant {
	changeToken: string;
	changeTokenExpiresInSeconds: number;
}

export interface LoginCompleteResponse extends Partial<LoginSessionGrant> {
	serverProof?: string;
	accountId: string;
	twoFactor?: TwoFactorPending;
}

export type TwoFactorVerifyResponse = {
	scope: 'login' | 'recovery' | 'password_change' | 'migration_stage' | 'migration_finalize';
	accountId: string;
	authScheme?: 'srp_v1' | 'opaque_v1';
} & Partial<LoginSessionGrant & RecoveryGrant & PasswordChangeGrant>;

export interface MigrationStatusResponse {
	authScheme: 'srp_v1' | 'opaque_v1';
	migrationState?: 'staged';
	masterKeyId?: string;
	credentialGeneration: number;
	recoveryScheme?: 'srp_v1' | 'opaque_v1';
}

export interface MigrationRegistrationInitRequest {
	grantToken: string;
	registrationRequest: string;
}

export interface MigrationRegistrationInitResponse {
	registrationResponse: string;
}

export interface MigrationStageRequest {
	grantToken: string;
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
	stagedEncryptedPrivateKey: string;
}

export interface MigrationFinalizeRequest {
	finalizeToken: string;
}

export interface PasswordChangeInitResponse {
	challengeId: string;
	salt: string;
	serverPublicEphemeral: string;
	modulus: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
	challengeTtlSeconds: number;
}

export interface PasswordChangeVerifyRequest {
	challengeId: string;
	clientPublicEphemeral: string;
	clientProof: string;
}

export interface PasswordChangeVerifyResponse extends Partial<PasswordChangeGrant> {
	serverProof: string;
	twoFactor?: TwoFactorPending;
}

export interface PasswordChangeCompleteRequest {
	changeToken: string;
	srpSalt: string;
	srpVerifier: string;
	keySalt: string;
	encryptedPrivateKey: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
}

export interface PasswordChangeOpaqueInitRequest {
	ke1: string;
}

export interface PasswordChangeOpaqueInitResponse {
	challengeId: string;
	ke2: string;
	challengeTtlSeconds: number;
}

export interface PasswordChangeOpaqueRegistrationInitRequest {
	registrationRequest: string;
}

export interface PasswordChangeOpaqueRegistrationInitResponse {
	registrationResponse: string;
}

export interface PasswordChangeOpaqueVerifyRequest {
	challengeId: string;
	ke3: string;
}

export interface PasswordChangeOpaqueVerifyResponse {
	twoFactor?: TwoFactorPending;
	changeToken?: string;
	changeTokenExpiresInSeconds?: number;
}

export interface PasswordChangeCompleteOpaqueRequest {
	changeToken: string;
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
}

export interface TwoFactorWebauthnCredential {
	id: string;
	name: string;
	createdAt: string;
	lastUsedAt?: string;
	kind: 'platform' | 'security_key';
	backupState?: boolean;
	userVerified?: boolean;
}

export interface TwoFactorStatus {
	enabled: boolean;
	totp?: { active: boolean; createdAt: string };
	webauthnCredentials: TwoFactorWebauthnCredential[];
	backupCodes?: { remaining: number; outdated: boolean; generatedAt?: string };
}

export type EnrollmentAction = 'totp_enroll' | 'webauthn_enroll';

export type TwoFactorProof =
	| { method: 'totp'; code: string }
	| { method: 'backupCode'; code: string }
	| { method: 'webauthn'; proofToken: string; credential: unknown };

export interface DeletionInitResponse {
	challengeId: string;
	salt: string;
	serverPublicEphemeral: string;
	modulus: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
	challengeTtlSeconds: number;
}

export interface DeletionConfirmRequest {
	challengeId: string;
	clientPublicEphemeral: string;
	clientProof: string;
	proof?: TwoFactorProof;
}

export interface DeletionConfirmResponse {
	serverProof?: string;
	requestedAt: string;
	purgeAt: string;
}

export interface AccountDeletionOpaqueInitRequest {
	ke1: string;
}

export interface AccountDeletionOpaqueInitResponse {
	challengeId: string;
	ke2: string;
	challengeTtlSeconds: number;
}

export interface AccountDeletionOpaqueConfirmRequest {
	challengeId: string;
	ke3: string;
	proof?: TwoFactorProof;
}

export interface PersistentHalfResponse {
	serverHalf: string;
}

export interface RefreshResponse {
	accessToken: string;
	tokenType: TokenType;
	expiresInSeconds: number;
	accountId: string;
	csrfToken?: string;
}

export type SessionClient = 'web' | 'mobile' | 'desktop' | 'migrator';

export interface SessionInfo {
	id: string;
	client: SessionClient;
	createdAt: string;
	lastUsedAt?: string;
	current: boolean;
	app?: PqOutdatedSession['app'];
	version?: string;
	belowMinimumVersion?: boolean;
}

export interface SessionListResponse {
	sessions: SessionInfo[];
}

export type SecurityEventAction =
	| 'signed_in'
	| 'signed_out'
	| 'session_revoked'
	| 'other_sessions_revoked'
	| 'session_reuse_detected'
	| 'password_changed'
	| 'recovery_phrase_set'
	| 'account_recovered'
	| 'totp_enabled'
	| 'totp_disabled'
	| 'webauthn_added'
	| 'webauthn_removed'
	| 'backup_codes_regenerated'
	| 'account_deletion_requested'
	| 'account_deletion_canceled';

export interface SecurityEventInfo {
	id: string;
	action: SecurityEventAction;
	client: SessionClient;
	occurredAt: string;
}

export interface SecurityEventListResponse {
	events: SecurityEventInfo[];
	nextCursor?: string | null;
}

export interface RecoverySetupRequest {
	srpSalt: string;
	srpVerifier: string;
	keySalt: string;
	encryptedPrivateKey: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
}

export interface RecoveryInitRequest {
	email: string;
}

export interface RecoveryInitResponse {
	challengeId: string;
	salt: string;
	serverPublicEphemeral: string;
	modulus: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
	challengeTtlSeconds: number;
}

export interface RecoveryCompleteRequest {
	challengeId: string;
	clientPublicEphemeral: string;
	clientProof: string;
}

export interface RecoveryCompleteResponse extends Partial<RecoveryGrant> {
	serverProof?: string;
	twoFactor?: TwoFactorPending;
}

export interface RecoveryResetRequest {
	resetToken: string;
	srpSalt: string;
	srpVerifier: string;
	keySalt: string;
	encryptedPrivateKey: string;
	kdfParamsVersion: number;
	srpParamsVersion: number;
}

export interface RecoverySetupOpaqueRequest {
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
}

export interface RecoveryOpaqueRegistrationInitRequest {
	registrationRequest: string;
}

export interface RecoveryOpaqueRegistrationInitResponse {
	registrationResponse: string;
}

export interface RecoveryOpaqueInitRequest {
	email: string;
	ke1: string;
}

export interface RecoveryOpaqueInitResponse {
	challengeId: string;
	accountId: string;
	ke2: string;
	challengeTtlSeconds: number;
}

export interface RecoveryOpaqueCompleteRequest {
	challengeId: string;
	ke3: string;
}

export interface RecoveryOpaqueCompleteResponse {
	twoFactor?: TwoFactorPending;
	encryptedPrivateKey?: string;
	wrappedMasterKey?: string;
	opaqueParamsVersion?: number;
	resetToken?: string;
	resetTokenExpiresInSeconds?: number;
}

export interface RecoveryResetOpaqueRegistrationInitRequest {
	resetToken: string;
	registrationRequest: string;
}

export interface RecoveryResetOpaqueRegistrationInitResponse {
	registrationResponse: string;
}

export interface RecoveryResetOpaqueRequest {
	resetToken: string;
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
}

export interface RecoveryResetAmkRotationRequest {
	resetToken: string;
	opaqueRecord: string;
	wrappedMasterKey: string;
	masterKeyId: string;
	opaqueParamsVersion: number;
	encryptedPrivateKey: string;
}

export interface DeletionStatus {
	requestedAt: string;
	purgeAt: string;
}

export type LifecycleStageWire = 'active' | 'grace' | 'suspended' | 'pending_deletion';

export interface LifecycleWelcomeBack {
	messagesDuringGrace?: number;
	bounceFrom?: string | null;
	bounceTo?: string | null;
}

export interface LifecycleInfo {
	stage: LifecycleStageWire;
	day0: string;
	suspendAt: string;
	deletionDate: string;
	expiryScreenShown: boolean;
	welcomeBack?: LifecycleWelcomeBack | null;
}

export interface MeResponse {
	accountId: string;
	authOriginEnrolled?: boolean;
	productKeysActive?: boolean;
	email: string;
	fullName: string;
	status: 'active' | 'disabled' | 'suspended';
	createdAt: string;
	recoveryEnabled?: boolean;
	avatarPath?: string | null;
	defaultReplyAddressId?: string | null;
	deletion?: DeletionStatus | null;
	lifecycle?: LifecycleInfo | null;
	keyFingerprint: string;
	keyVersion: number;
	keyRotationBlocker?: KeyRotationBlocker;
	pqAdmissionBlocker?: PqAdmissionBlocker;
	pqKeyFingerprint?: string;
	pqKeyVersion?: number;
	mailWriteProfile?: MailWriteProfile;
	pqOutdatedSessions?: PqOutdatedSession[];
}

export type MailWriteProfile = 'mail-classic-v1' | 'mail-pq-v1';

export interface PqOutdatedSession {
	id: string;
	app: 'web' | 'desktop' | 'ios' | 'android' | 'mobile';
	version?: string;
}

export type KeyRotationBlocker = 'sign_in_upgrade_required' | 'recovery_upgrade_required';

export type PqAdmissionBlocker = 'unavailable' | 'not_admitted' | 'rollout_stopped' | 'device_outdated';

export interface DecryptFailure {
	profile: 'mail-classic-v1' | 'mail-pq-v1' | 'unknown';
	kind: 'preview' | 'body' | 'attachment';
	count: number;
}

export interface DecryptFailureReport {
	failures: DecryptFailure[];
}

export type AccountKeyScope = 'external' | 'internal-pq';

export interface AccountKey {
	scope?: AccountKeyScope;
	keyVersion: number;
	keyFingerprint: string;
	keyAlgorithm: string;
	publicKeyArmored: string;
	encryptedPrivateKey?: string;
	privateState?: 'available' | 'migration-only' | 'archive-only' | 'destroyed-managed' | 'unavailable';
	isCurrent: boolean;
	activatedAt?: string;
	retiredAt?: string;
	transitions: KeyRotationTransition[];
}

export interface AccountKeyListResponse {
	currentVersion: number;
	currentPqVersion?: number;
	keys: AccountKey[];
}

export interface KeyRotationTransition {
	previousKeyFingerprint: string;
	signature: string;
}

export interface KeyRotationRequest {
	scope?: AccountKeyScope;
	expectedKeyVersion: number;
	publicKeyArmored: string;
	encryptedPrivateKey: string;
	transitions: KeyRotationTransition[];
	pqEndorsement?: KeyRotationTransition;
}

export interface AddInternalPqKeyRequest {
	publicKeyArmored: string;
	encryptedPrivateKey: string;
	introduction: KeyRotationTransition;
	proofOfPossession: string;
}

export interface AccountLookupPQKey {
	publicKeyArmored: string;
	previousKey?: AccountLookupPreviousKey;
	keyTransitionPages?: string[];
}

export interface DirectoryStatementWire {
	address: string;
	accountId: string;
	keyFingerprint: string;
	keyAlgorithm: string;
	version: number;
	issuedAt: string;
	signingKeyFingerprint: string;
}

export interface AccountLookupPreviousKey {
	fingerprint: string;
	publicKeyArmored: string;
}

export interface AccountLookupResponse {
	accountId: string;
	email: string;
	fullName: string;
	workspaceId?: string;
	shared?: boolean;
	publicKeyArmored: string;
	directoryStatement: DirectoryStatementWire;
	directoryStatementRaw?: string;
	directorySignature: string;
	previousKey?: AccountLookupPreviousKey;
	keyTransitionPages?: string[];
	pqKey?: AccountLookupPQKey;
	tlogProof?: string;
	delegations?: SigningDelegation[];
	readDelegates?: ReadDelegate[];
	mailIdentity?: MailIdentity;
}

export interface MailIdentity {
	authorityKey: string;
	authorityEpoch: number;
	delegations: { revision: number; record: string; signature: string }[];
	statement: string;
	statementSignature: string;
	statementTlogProof?: string;
}

export interface ReadDelegate {
	id: string;
	publicKeyArmored: string;
	statement: string;
	statementSignature: string;
	tlogProof?: string;
}

export interface DirectoryLogRecord {
	index: number;
	record: string;
	signature: string;
}

export interface DirectoryLogRecordsResponse {
	records: DirectoryLogRecord[];
}

export interface AddressAvatar {
	address: string;
	avatarPath: string;
}

export interface ResolveAvatarsResponse {
	avatars: AddressAvatar[];
}

export interface AccountSettingsResponse {
	sections: Record<string, Record<string, unknown>>;
}

export interface AccountSettingsSectionResponse {
	section: string;
	value: Record<string, unknown>;
}

export class ApiCallError extends Error {
	status: number;
	envelope: ErrorEnvelope | null;
	retryAfterSeconds: number | null;
	constructor(status: number, envelope: ErrorEnvelope | null, message: string, retryAfterSeconds: number | null = null) {
		super(message);
		this.status = status;
		this.envelope = envelope;
		this.retryAfterSeconds = retryAfterSeconds ?? envelope?.error?.retryAfterSeconds ?? null;
		this.name = 'ApiCallError';
	}
}
