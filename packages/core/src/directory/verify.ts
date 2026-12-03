import * as openpgp from 'openpgp';
import {
	DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX,
	DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED
} from './signing-key';
import { getSeen, ownPostQuantumSeen, upsertSeen } from './seen-idb';
import { keyLabel, labelMatchesKey } from './keyLabel';
import { LABEL_PQ_V6 } from './labels';
import { isProductIdentity } from '$core/keys/productIdentity';
import {
	DirectoryVerificationError,
	type DirectoryVerificationCode,
	type DirectoryVerificationDetails,
	type TlogOutcome
} from './errors';
import {
	decodeStrictBase64,
	parseStatementBytes,
	statementKey,
	StatementParseError,
	type DirectoryStatement,
	type StatementKey,
	type StatementKeyTransition
} from './statement';
import { fingerprintHexOf, KeyTransitionError, verifyKeyTransition } from './key-transition';
import { TLOG_POLICY } from './tlog/policy';
import { tlogStateStore } from './tlog/state-idb';
import { lookupAccount } from '$core/api/accounts';
import { verifyTlogProof, type TlogConsistencyProof } from './tlog/verify-tlog';
import { checkMailIdentity, mailIdentityStatement, markBefore, type MailIdentityInput, type MailIdentityMark } from './mailIdentity';
import { productLabel } from './productStatement';
import { arrayBufferBytes } from '../keys/bytes';
import { transitionFrom } from './transitions';

export { transitionFrom } from './transitions';

export { DirectoryVerificationError } from './errors';
export type { DirectoryVerificationCode, DirectoryVerificationDetails, TlogOutcome } from './errors';
export type { DirectoryStatement, StatementKeyTransition } from './statement';

export interface PreviousKeyInput {
	fingerprint: string;
	publicKeyArmored: string;
}

export interface LookupPQKeyInput {
	publicKeyArmored: string;
	previousKey?: PreviousKeyInput;
	keyTransitionPages?: string[];
}

export interface LookupInputForVerification {
	publicKeyArmored: string;
	pqKey?: LookupPQKeyInput;
	directoryStatementRaw?: string;
	directorySignature: string;
	tlogProof?: string;
	tlogConsistency?: TlogConsistencyProof;
	previousKey?: PreviousKeyInput;
	keyTransitionPages?: string[];
	mailIdentity?: MailIdentityInput;
}

let cachedSigningKey: openpgp.PublicKey | null = null;

async function loadSigningKey(): Promise<openpgp.PublicKey> {
	if (cachedSigningKey) return cachedSigningKey;
	cachedSigningKey = (await openpgp.readKey({
		armoredKey: DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED
	})) as openpgp.PublicKey;
	return cachedSigningKey;
}


export interface KeyTransitionResult {
	previousFingerprint: string;
	retiredAt: string;
	retiredAtMillis: number;
}

export interface DirectoryVerificationResult {
	statement: DirectoryStatement;
	publicKeyArmored: string;
	pqPublicKeyArmored?: string;
	verifiedAt: Date;
	firstContact: boolean;
	tlog: TlogOutcome;
	transition?: KeyTransitionResult;
}

export interface VerifyOptions {
	acceptFingerprint?: string;
}

function parseRaw(raw: string | undefined, requestedAddress: string): {
	bytes: Uint8Array;
	statement: DirectoryStatement;
} {
	const bytes = raw ? decodeStrictBase64(raw) : null;
	if (!bytes) {
		throw new DirectoryVerificationError('statement_malformed', 'lookup carries no statement bytes', {
			requestedAddress,
			statementError: 'missing'
		});
	}
	try {
		return { bytes, statement: parseStatementBytes(bytes) };
	} catch (e) {
		if (e instanceof StatementParseError) {
			throw new DirectoryVerificationError('statement_malformed', e.message, {
				requestedAddress,
				statementError: e.kind,
				statementField: e.field
			});
		}
		throw e;
	}
}

async function verifyDirectorySignature(
	raw: Uint8Array,
	signatureB64: string,
	requestedAddress: string
): Promise<void> {
	const details = {
		requestedAddress,
		expectedSignerFingerprint: DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX.toLowerCase()
	};
	const signatureBytes = decodeStrictBase64(signatureB64);
	if (!signatureBytes) {
		throw new DirectoryVerificationError('signature_invalid', 'directory signature is not base64', details);
	}
	let signature;
	try {
		signature = await openpgp.readSignature({ binarySignature: arrayBufferBytes(signatureBytes) });
	} catch (e) {
		throw new DirectoryVerificationError(
			'signature_invalid',
			e instanceof Error ? e.message : 'cannot parse signature',
			details
		);
	}
	let verifyResult;
	try {
		verifyResult = await openpgp.verify({
			message: await openpgp.createMessage({ binary: arrayBufferBytes(raw) }),
			signature,
			verificationKeys: await loadSigningKey()
		});
	} catch (e) {
		throw new DirectoryVerificationError(
			'signature_invalid',
			e instanceof Error ? e.message : 'verify threw',
			details
		);
	}
	for (const sig of verifyResult.signatures) {
		try {
			await sig.verified;
			return;
		} catch {
			continue;
		}
	}
	throw new DirectoryVerificationError('signature_invalid', 'no valid signature on statement', details);
}

async function readServedKey(
	armored: string,
	stmt: DirectoryStatement,
	requestedAddress: string
): Promise<openpgp.Key> {
	try {
		return await openpgp.readKey({ armoredKey: armored });
	} catch (e) {
		throw new DirectoryVerificationError(
			'fingerprint_mismatch',
			e instanceof Error ? e.message : 'served key is unreadable',
			{ requestedAddress, signedKeyFingerprint: stmt.keyFingerprint }
		);
	}
}

export interface DirectoryRecordInput {
	raw: Uint8Array;
	signatureB64: string;
	label: string;
	tlogProof?: string;
	tlogConsistency?: TlogConsistencyProof;
	refetchConsistency: (since: number) => Promise<TlogConsistencyProof | undefined>;
}

export async function verifyDirectoryRecord(input: DirectoryRecordInput): Promise<TlogOutcome> {
	await verifyDirectorySignature(input.raw, input.signatureB64, input.label);
	if (!TLOG_POLICY) return { state: 'not_configured' };
	const policy = TLOG_POLICY;
	try {
		const details = await verifyTlogProof(input.tlogProof, input.raw, input.label, policy, {
			nowMillis: Date.now(),
			store: tlogStateStore,
			consistency: input.tlogConsistency,
			refetchConsistency: input.refetchConsistency
		});
		return { state: 'verified', ...details };
	} catch (e) {
		const err =
			e instanceof DirectoryVerificationError
				? e
				: new DirectoryVerificationError('tlog_proof_malformed', e instanceof Error ? e.message : 'tlog check failed', {
						logOrigin: policy.origin
					});
		if (policy.mode === 'enforce') throw err;
		return { state: 'failed', code: err.code, details: err.details };
	}
}

async function checkTlog(
	lookup: LookupInputForVerification,
	raw: Uint8Array,
	requestedAddress: string
): Promise<{ outcome: TlogOutcome; enforced: DirectoryVerificationError | null }> {
	if (!TLOG_POLICY) return { outcome: { state: 'not_configured' }, enforced: null };
	const policy = TLOG_POLICY;
	try {
		const details = await verifyTlogProof(lookup.tlogProof, raw, requestedAddress.toLowerCase(), policy, {
			nowMillis: Date.now(),
			store: tlogStateStore,
			consistency: lookup.tlogConsistency,
			refetchConsistency: async (since) =>
				(await lookupAccount(requestedAddress, since)).tlogConsistency
		});
		return { outcome: { state: 'verified', ...details }, enforced: null };
	} catch (e) {
		const err =
			e instanceof DirectoryVerificationError
				? e
				: new DirectoryVerificationError(
						'tlog_proof_malformed',
						e instanceof Error ? e.message : 'tlog check failed',
						{ logOrigin: policy.origin }
					);
		return {
			outcome: { state: 'failed', code: err.code, details: err.details },
			enforced: policy.mode === 'enforce' ? err : null
		};
	}
}

const PENDING_TLOG_CODES: ReadonlySet<DirectoryVerificationCode> = new Set(['tlog_proof_missing']);

async function previousFromDirectory(
	requested: string,
	scope: 'external' | 'internal-pq',
	fingerprint: string
): Promise<PreviousKeyInput | undefined> {
	try {
		const res =
			scope === 'external'
				? await lookupAccount(requested, undefined, fingerprint)
				: await lookupAccount(requested, undefined, undefined, fingerprint);
		return scope === 'external' ? res.previousKey : res.pqKey?.previousKey;
	} catch {
		return undefined;
	}
}

async function previousKeyFor(
	served: PreviousKeyInput | undefined,
	requested: string,
	scope: 'external' | 'internal-pq',
	fingerprint: string
): Promise<string | null> {
	return (
		(await previousKeyMatching(served, fingerprint)) ??
		(await previousKeyMatching(await previousFromDirectory(requested, scope, fingerprint), fingerprint))
	);
}

async function previousKeyMatching(
	previousKey: PreviousKeyInput | undefined,
	fingerprint: string
): Promise<string | null> {
	if (!previousKey?.publicKeyArmored) return null;
	try {
		const key = await openpgp.readKey({ armoredKey: previousKey.publicKeyArmored });
		return fingerprintHexOf(key) === fingerprint ? previousKey.publicKeyArmored : null;
	} catch {
		return null;
	}
}

export async function verifiedPreviousKey(
	stmt: DirectoryStatement,
	previousKey: PreviousKeyInput | undefined,
	fingerprint: string,
	pages: string[] = []
): Promise<{ publicKeyArmored: string; transition: StatementKeyTransition } | null> {
	const transition = await transitionFrom(stmt, fingerprint, pages);
	if (!transition) return null;
	const armored = await previousKeyMatching(previousKey, transition.previousKeyFingerprint);
	if (!armored) return null;
	try {
		await verifyKeyTransition({
			accountId: stmt.accountId,
			newKeyFingerprint: stmt.keyFingerprint,
			previousKeyFingerprint: transition.previousKeyFingerprint,
			signature: transition.signature,
			previousPublicKeyArmored: armored
		});
	} catch {
		return null;
	}
	return { publicKeyArmored: armored, transition };
}

interface CheckedStatement {
	stmt: DirectoryStatement;
	address: string;
	tlog: TlogOutcome;
	enforced: DirectoryVerificationError | null;
	mailIdentity: MailIdentityMark | null;
}

async function checkMailIdentityOf(
	lookup: LookupInputForVerification,
	stmt: DirectoryStatement,
	servedKey: openpgp.Key,
	requested: string
): Promise<MailIdentityMark | null> {
	const input = lookup.mailIdentity;
	if (!input) return null;
	const raw = mailIdentityStatement(input, stmt.accountId, requested);
	try {
		await verifyDirectoryRecord({
			raw,
			signatureB64: input.statementSignature,
			label: productLabel('app', stmt.accountId),
			tlogProof: input.statementTlogProof,
			tlogConsistency: input.statementTlogConsistency,
			refetchConsistency: async (since) => (await lookupAccount(requested, since)).mailIdentity?.statementTlogConsistency
		});
	} catch (e) {
		if (e instanceof DirectoryVerificationError && PENDING_TLOG_CODES.has(e.code)) return null;
		throw e;
	}
	return checkMailIdentity(input, stmt.accountId, raw, servedKey, lookup.publicKeyArmored, requested);
}

async function checkStatement(
	lookup: LookupInputForVerification,
	requested: string
): Promise<CheckedStatement> {
	const { bytes: raw, statement: stmt } = parseRaw(lookup.directoryStatementRaw, requested);

	if (stmt.signingKeyFingerprint !== DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX.toLowerCase()) {
		throw new DirectoryVerificationError(
			'signing_key_mismatch',
			`statement signed by ${stmt.signingKeyFingerprint} but pinned key is ${DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX}`,
			{
				requestedAddress: requested,
				expectedSignerFingerprint: DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX.toLowerCase(),
				actualSignerFingerprint: stmt.signingKeyFingerprint
			}
		);
	}

	await verifyDirectorySignature(raw, lookup.directorySignature, requested);

	const address = stmt.address.toLowerCase();
	if (address !== requested.toLowerCase()) {
		throw new DirectoryVerificationError(
			'address_mismatch',
			`statement address ${stmt.address} != requested ${requested}`,
			{ requestedAddress: requested, statementAddress: address }
		);
	}

	const servedKey = await readServedKey(lookup.publicKeyArmored, stmt, requested);
	if (isProductIdentity(servedKey)) {
		throw new DirectoryVerificationError('algorithm_mismatch', 'served key is a product identity, not a mail key', {
			requestedAddress: requested,
			keyAlgorithm: stmt.keyAlgorithm,
			servedKeyAlgorithm: keyLabel(servedKey)
		});
	}
	if (!labelMatchesKey(stmt.keyAlgorithm, servedKey, stmt.issuedAt)) {
		throw new DirectoryVerificationError('algorithm_mismatch', `unsupported algorithm ${stmt.keyAlgorithm}`, {
			requestedAddress: requested,
			keyAlgorithm: stmt.keyAlgorithm,
			servedKeyAlgorithm: keyLabel(servedKey)
		});
	}

	const servedFp = fingerprintHexOf(servedKey);
	if (servedFp !== stmt.keyFingerprint) {
		throw new DirectoryVerificationError(
			'fingerprint_mismatch',
			`served key fp ${servedFp} != statement fp ${stmt.keyFingerprint}`,
			{
				requestedAddress: requested,
				signedKeyFingerprint: stmt.keyFingerprint,
				servedKeyFingerprint: servedFp
			}
		);
	}

	if (keyLabel(servedKey) === LABEL_PQ_V6) {
		throw new DirectoryVerificationError('scope_profile', 'the external key must stay classical', {
			requestedAddress: requested,
			keyAlgorithm: stmt.keyAlgorithm
		});
	}
	await checkPQKey(lookup, stmt, requested);

	const mailIdentity = await checkMailIdentityOf(lookup, stmt, servedKey, requested);
	const { outcome: tlog, enforced } = await checkTlog(lookup, raw, requested);
	return { stmt, address, tlog, enforced, mailIdentity };
}

async function checkPQKey(lookup: LookupInputForVerification, stmt: DirectoryStatement, requested: string): Promise<void> {
	const listed = statementKey(stmt, 'internal-pq');
	if (!listed && !lookup.pqKey) return;
	if (!listed || !lookup.pqKey) {
		throw new DirectoryVerificationError('scope_mismatch', 'served keys do not match the statement scopes', {
			requestedAddress: requested
		});
	}
	let key: openpgp.Key;
	try {
		key = await openpgp.readKey({ armoredKey: lookup.pqKey.publicKeyArmored });
	} catch (e) {
		throw new DirectoryVerificationError('fingerprint_mismatch', e instanceof Error ? e.message : 'served pq key is unreadable', {
			requestedAddress: requested,
			signedKeyFingerprint: listed.keyFingerprint
		});
	}
	if (isProductIdentity(key) || !labelMatchesKey(listed.keyAlgorithm, key, stmt.issuedAt)) {
		throw new DirectoryVerificationError('algorithm_mismatch', `unsupported algorithm ${listed.keyAlgorithm}`, {
			requestedAddress: requested,
			keyAlgorithm: listed.keyAlgorithm,
			servedKeyAlgorithm: keyLabel(key)
		});
	}
	const servedFp = fingerprintHexOf(key);
	if (servedFp !== listed.keyFingerprint) {
		throw new DirectoryVerificationError('fingerprint_mismatch', `served pq key fp ${servedFp} != statement fp ${listed.keyFingerprint}`, {
			requestedAddress: requested,
			signedKeyFingerprint: listed.keyFingerprint,
			servedKeyFingerprint: servedFp
		});
	}
	if (keyLabel(key) !== LABEL_PQ_V6) {
		throw new DirectoryVerificationError('scope_profile', 'the internal-pq key is not a mail-pq-v1 key', {
			requestedAddress: requested,
			keyAlgorithm: listed.keyAlgorithm
		});
	}
	if (!(await boundToExternal(stmt, listed, lookup))) {
		throw new DirectoryVerificationError('pq_key_unbound', 'the internal-pq key carries no endorsement by the external key', {
			requestedAddress: requested,
			currentFingerprint: listed.keyFingerprint
		});
	}
}

async function boundToExternal(stmt: DirectoryStatement, listed: StatementKey, lookup: LookupInputForVerification): Promise<boolean> {
	const element = listed.keyTransitions.find((t) => t.previousKeyFingerprint === stmt.keyFingerprint);
	if (!element) return false;
	try {
		await verifyKeyTransition({
			accountId: stmt.accountId,
			scope: 'internal-pq',
			newKeyFingerprint: listed.keyFingerprint,
			previousKeyFingerprint: stmt.keyFingerprint,
			signature: element.signature,
			previousPublicKeyArmored: lookup.publicKeyArmored
		});
		return true;
	} catch {
		return false;
	}
}

export async function verifyDirectoryLookup(
	lookup: LookupInputForVerification,
	requestedAddressNormalised: string,
	opts: VerifyOptions = {}
): Promise<DirectoryVerificationResult> {
	const requested = requestedAddressNormalised;
	const { stmt, address, tlog, enforced, mailIdentity } = await checkStatement(lookup, requested);
	try {
		return await settlePin(lookup, stmt, address, requested, tlog, enforced, mailIdentity, opts);
	} catch (e) {
		if (e instanceof DirectoryVerificationError && !e.tlog) e.tlog = tlog;
		throw e;
	}
}

export interface OwnKeyExpectation {
	accountId: string;
	keyFingerprint: string;
	pqKeyFingerprint?: string;
}

export type OwnStatementResult =
	| { state: 'verified'; statement: DirectoryStatement }
	| { state: 'pending'; statement: DirectoryStatement; code: DirectoryVerificationCode }
	| {
			state: 'unverified';
			statement: DirectoryStatement;
			code: 'fingerprint_changed' | 'version_rolled_back' | 'pq_key_removed' | 'pq_key_changed';
	  };

export function ownBaselineKey(accountId: string, address: string): string {
	return `own:${accountId}:${address}`;
}

export async function verifyOwnStatement(
	lookup: LookupInputForVerification,
	requestedAddressNormalised: string,
	expected: OwnKeyExpectation
): Promise<OwnStatementResult> {
	const requested = requestedAddressNormalised;
	const { stmt, address, tlog, enforced } = await checkStatement(lookup, requested);
	if (stmt.accountId !== expected.accountId || stmt.keyFingerprint !== expected.keyFingerprint.toLowerCase()) {
		return { state: 'unverified', statement: stmt, code: 'fingerprint_changed' };
	}
	const baselineKey = ownBaselineKey(expected.accountId, address);
	const [pinned, baseline] = await Promise.all([getSeen(address), getSeen(baselineKey)]);
	if (rolledBack(pinned, stmt) || rolledBack(baseline, stmt)) {
		return { state: 'unverified', statement: stmt, code: 'version_rolled_back' };
	}
	const listedPQ = statementKey(stmt, 'internal-pq')?.keyFingerprint;
	const expectedPQ = expected.pqKeyFingerprint?.toLowerCase();
	if (!listedPQ && (expectedPQ || baseline?.pqKeyFingerprint || (await ownPostQuantumSeen(expected.accountId)))) {
		return { state: 'unverified', statement: stmt, code: 'pq_key_removed' };
	}
	if (listedPQ && listedPQ !== expectedPQ) {
		return { state: 'unverified', statement: stmt, code: 'pq_key_changed' };
	}
	if (tlog.state === 'failed' && PENDING_TLOG_CODES.has(tlog.code)) {
		return { state: 'pending', statement: stmt, code: tlog.code };
	}
	if (enforced) throw enforced;
	const now = Date.now();
	await upsertSeen({
		address: baselineKey,
		version: Math.max(stmt.version, baseline?.version ?? 0),
		keyFingerprint: stmt.keyFingerprint,
		pqKeyFingerprint: listedPQ,
		accountId: stmt.accountId,
		firstSeenAt: baseline?.firstSeenAt ?? now,
		lastSeenAt: now
	});
	return { state: 'verified', statement: stmt };
}

type SeenRecord = Awaited<ReturnType<typeof getSeen>>;

function rolledBack(seen: SeenRecord, stmt: DirectoryStatement): boolean {
	if (!seen) return false;
	return (
		stmt.version < seen.version ||
		(stmt.version === seen.version && seen.keyFingerprint.toLowerCase() !== stmt.keyFingerprint)
	);
}

function refuseRollback(seen: SeenRecord, stmt: DirectoryStatement, requested: string): void {
	if (seen && rolledBack(seen, stmt)) {
		const pinned = seen.keyFingerprint.toLowerCase();
		throw new DirectoryVerificationError(
			'version_rolled_back',
			`statement version ${stmt.version} does not supersede last seen ${seen.version}`,
			{
				requestedAddress: requested,
				previousVersion: seen.version,
				currentVersion: stmt.version,
				previousFingerprint: pinned,
				currentFingerprint: stmt.keyFingerprint
			}
		);
	}
}

async function settlePin(
	lookup: LookupInputForVerification,
	stmt: DirectoryStatement,
	address: string,
	requested: string,
	tlog: TlogOutcome,
	enforced: DirectoryVerificationError | null,
	mailIdentity: MailIdentityMark | null,
	opts: VerifyOptions
): Promise<DirectoryVerificationResult> {
	const seen = await getSeen(address);
	const pinned = seen?.keyFingerprint.toLowerCase();
	const changed = seen != null && pinned !== stmt.keyFingerprint;
	refuseRollback(seen, stmt, requested);
	const accountChanged = !!seen?.accountId && seen.accountId !== stmt.accountId;
	if (seen && pinned && accountChanged && opts.acceptFingerprint?.toLowerCase() !== stmt.keyFingerprint) {
		throw (
			enforced ??
			new DirectoryVerificationError('fingerprint_changed', `statement account ${stmt.accountId} != last pinned ${seen.accountId}`, {
				requestedAddress: requested,
				previousFingerprint: pinned,
				currentFingerprint: stmt.keyFingerprint,
				previousVersion: seen.version,
				currentVersion: stmt.version,
				previousVerifiedAtMillis: seen.lastSeenAt,
				transition: 'account_changed'
			})
		);
	}

	let transition: KeyTransitionResult | undefined;
	if (seen && pinned && changed) {
		const changeDetails: DirectoryVerificationDetails = {
			requestedAddress: requested,
			previousFingerprint: pinned,
			currentFingerprint: stmt.keyFingerprint,
			previousVersion: seen.version,
			currentVersion: stmt.version,
			previousVerifiedAtMillis: seen.lastSeenAt
		};
		const accepted = opts.acceptFingerprint?.toLowerCase() === stmt.keyFingerprint;
		if (!accepted) {
			const element = await transitionFrom(stmt, pinned, lookup.keyTransitionPages);
			const prompt = (
				state: DirectoryVerificationDetails['transition'],
				tlogCode?: DirectoryVerificationCode
			) => {
				if (enforced) return enforced;
				return new DirectoryVerificationError(
					'fingerprint_changed',
					`statement key fp ${stmt.keyFingerprint} != last pinned ${pinned}`,
					{ ...changeDetails, transition: state, tlogCode }
				);
			};
			if (!element) throw prompt('absent');
			if (accountChanged) throw prompt('account_changed');
			const previousArmored = await previousKeyFor(lookup.previousKey, requested, 'external', pinned);
			if (!previousArmored) throw prompt('previous_key_unavailable');
			try {
				await verifyKeyTransition({
					accountId: stmt.accountId,
					newKeyFingerprint: stmt.keyFingerprint,
					previousKeyFingerprint: pinned,
					signature: element.signature,
					previousPublicKeyArmored: previousArmored
				});
			} catch (e) {
				throw new DirectoryVerificationError(
					'key_transition_invalid',
					e instanceof Error ? e.message : 'endorsement does not verify',
					{
						...changeDetails,
						transitionError: e instanceof KeyTransitionError ? e.code : undefined
					}
				);
			}
			if (tlog.state !== 'verified') {
				const tlogCode = tlog.state === 'failed' ? tlog.code : undefined;
				if (!tlogCode || !PENDING_TLOG_CODES.has(tlogCode)) throw prompt('log_unverified', tlogCode);
				throw new DirectoryVerificationError('tlog_pending', 'the key change is not logged yet', {
					...changeDetails,
					retiredAtMillis: element.retiredAtMillis,
					tlogCode
				});
			}
			transition = {
				previousFingerprint: pinned,
				retiredAt: element.retiredAt,
				retiredAtMillis: element.retiredAtMillis
			};
		}
	}

	await settlePQPin(lookup, stmt, seen, requested);

	if (enforced) throw enforced;

	const pinnedIdentity = seen?.mailIdentity && seen.accountId === stmt.accountId ? seen.mailIdentity : undefined;
	if (pinnedIdentity && (!mailIdentity || markBefore(mailIdentity, pinnedIdentity))) {
		throw new DirectoryVerificationError('mail_identity_rolled_back', 'the account-signed record of this key is missing or older than one seen before', {
			requestedAddress: requested,
			previousVersion: pinnedIdentity.delegationRevision,
			currentVersion: mailIdentity?.delegationRevision
		});
	}

	const now = Date.now();
	await upsertSeen({
		address,
		version: Math.max(stmt.version, seen?.version ?? 0),
		keyFingerprint: stmt.keyFingerprint,
		pqKeyFingerprint: statementKey(stmt, 'internal-pq')?.keyFingerprint,
		accountId: stmt.accountId,
		firstSeenAt: seen?.firstSeenAt ?? now,
		lastSeenAt: now,
		mailIdentity: mailIdentity ?? pinnedIdentity
	});

	return {
		statement: stmt,
		publicKeyArmored: lookup.publicKeyArmored,
		pqPublicKeyArmored: lookup.pqKey?.publicKeyArmored,
		verifiedAt: new Date(now),
		firstContact: seen == null,
		tlog,
		transition
	};
}

async function settlePQPin(
	lookup: LookupInputForVerification,
	stmt: DirectoryStatement,
	seen: SeenRecord,
	requested: string
): Promise<void> {
	const pinned = seen?.pqKeyFingerprint?.toLowerCase();
	if (!pinned || (seen?.accountId && seen.accountId !== stmt.accountId)) return;
	const listed = statementKey(stmt, 'internal-pq');
	if (!listed) {
		throw new DirectoryVerificationError('pq_key_removed', 'the post-quantum key pinned for this address is gone', {
			requestedAddress: requested,
			previousFingerprint: pinned
		});
	}
	if (listed.keyFingerprint === pinned) return;
	const element = await transitionFrom(stmt, pinned, lookup.pqKey?.keyTransitionPages, 'internal-pq');
	const previous = element ? await previousKeyFor(lookup.pqKey?.previousKey, requested, 'internal-pq', pinned) : null;
	if (!element || !previous) {
		throw new DirectoryVerificationError('pq_key_changed', `pq key fp ${listed.keyFingerprint} != last pinned ${pinned}`, {
			requestedAddress: requested,
			previousFingerprint: pinned,
			currentFingerprint: listed.keyFingerprint
		});
	}
	try {
		await verifyKeyTransition({
			accountId: stmt.accountId,
			scope: 'internal-pq',
			newKeyFingerprint: listed.keyFingerprint,
			previousKeyFingerprint: pinned,
			signature: element.signature,
			previousPublicKeyArmored: previous
		});
	} catch (e) {
		throw new DirectoryVerificationError('key_transition_invalid', e instanceof Error ? e.message : 'endorsement does not verify', {
			requestedAddress: requested,
			previousFingerprint: pinned,
			currentFingerprint: listed.keyFingerprint,
			transitionError: e instanceof KeyTransitionError ? e.code : undefined
		});
	}
}
