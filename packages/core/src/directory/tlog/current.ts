import { sha256 } from '@noble/hashes/sha2.js';
import { accountStateLabel, parseAccountState } from '../accountState';
import { canonicaliseDelegation, parseDelegationStatement } from '../delegation-statement';
import { DirectoryVerificationError, type DirectoryVerificationCode } from '../errors';
import { parseProductStatement, productLabel } from '../productStatement';
import { canonicaliseReadDelegation, parseReadDelegationStatement } from '../read-delegation-statement';
import { signedByDirectory } from '../signature';
import { wasDirectorySigner } from '../signers';
import { parseStatementBytes } from '../statement';
import { bytesEqual, bytesToHex } from './bytes';
import type { LeafMatches } from './leaf-index';

export interface LoggedRecord {
	index: number;
	epoch?: string;
	record: Uint8Array;
	signature: Uint8Array;
}

export type CurrentVerdict = { recordsNeeded: true } | { recordsNeeded: false; leafIndex: number; trustReset: boolean };

interface StreamRecord {
	stream: string;
	version: number;
	account: string;
	signer: string;
	head?: string;
	previousHead?: string | null;
}

const entryOf = ({ epoch, index }: { epoch?: string; index: number }) => `${epoch ?? ''}/${index}`;

type HashedRecord = StreamRecord & { hash: string; index: number };

export async function checkCurrent(
	matches: LeafMatches,
	label: string,
	statement: Uint8Array,
	records: LoggedRecord[] | null
): Promise<CurrentVerdict> {
	const refuse = (code: DirectoryVerificationCode, message: string) =>
		new DirectoryVerificationError(code, message, {
			logOrigin: matches.checkpoint.origin,
			treeSize: matches.checkpoint.treeSize,
			requestedAddress: label
		});
	const served = sha256(statement);
	const leaf = matches.leaves.find((l) => bytesEqual(l.recordHash, served));
	if (!leaf) throw refuse('tlog_not_current', 'the served statement is not in the log');
	if (matches.leaves.length === 1) return { recordsNeeded: false, leafIndex: leaf.index, trustReset: false };
	if (!records) return { recordsNeeded: true };

	const covered = new Map<string, LoggedRecord>();
	for (const r of records) {
		if (!r.epoch && r.index >= matches.checkpoint.treeSize) continue;
		if (covered.has(entryOf(r))) throw refuse('tlog_records_incomplete', 'a log entry is served twice');
		covered.set(entryOf(r), r);
	}
	if (covered.size !== matches.leaves.length) {
		throw refuse('tlog_records_incomplete', 'the served records do not cover the log entries');
	}

	const name = label.trim().toLowerCase();
	const ordered = matches.leaves.map((l) => {
		const record = covered.get(entryOf(l));
		if (!record || !bytesEqual(sha256(record.record), l.recordHash)) {
			throw refuse('tlog_records_incomplete', 'a served record differs from its log entry');
		}
		return record;
	});
	const parsed: HashedRecord[] = [];
	for (const record of ordered) {
		const known = parseRecord(name, record.record);
		const signed =
			!!known && wasDirectorySigner(known.signer) && (await signedByDirectory(record.record, record.signature, 'history').catch(() => false));
		if (!known || !signed) throw refuse('tlog_record_unknown', `log entry ${record.index} cannot be verified`);
		parsed.push({ ...known, hash: bytesToHex(sha256(record.record)), index: record.index });
	}

	const streams = Map.groupBy(parsed, (r) => r.stream);
	for (const stream of streams.values()) {
		stream.sort((a, b) => a.version - b.version);
		for (let i = 1; i < stream.length; i++) {
			const [previous, current] = [stream[i - 1], stream[i]];
			if (previous.version === current.version) {
				if (previous.hash !== current.hash) throw refuse('tlog_equivocation', 'one version has two contents');
			} else if (current.head && current.version === previous.version + 1 && current.previousHead !== previous.head) {
				throw refuse('tlog_equivocation', 'an account head does not follow the previous one');
			}
		}
	}
	const servedHash = bytesToHex(served);
	const history = streams.get(parsed.find((r) => r.hash === servedHash)!.stream)!;
	const newest = history[history.length - 1];
	if (newest.hash !== servedHash) throw refuse('tlog_not_current', 'a newer version is in the log');
	return { recordsNeeded: false, leafIndex: newest.index, trustReset: history.some((r) => r.account !== history[0].account) };
}

function parseRecord(label: string, raw: Uint8Array): StreamRecord | null {
	try {
		if (label.startsWith('account-state/')) return accountStateRecord(label, raw);
		if (label.startsWith('product:')) return productRecord(label, raw);
		return addressRecord(label, raw);
	} catch {
		return null;
	}
}

function accountStateRecord(label: string, raw: Uint8Array): StreamRecord | null {
	const s = parseAccountState(raw);
	if (!s || accountStateLabel(s.accountId) !== label) return null;
	return {
		stream: 'account-state',
		version: s.stateRevision,
		account: s.accountId,
		signer: s.signingKeyFingerprint,
		head: s.headHash,
		previousHead: s.previousHeadHash
	};
}

function productRecord(label: string, raw: Uint8Array): StreamRecord | null {
	const s = parseProductStatement(raw);
	if (!s || !isVersion(s.version) || productLabel(s.product, s.accountId) !== label) return null;
	return { stream: 'product-identity', version: s.version, account: s.accountId, signer: s.signingKeyFingerprint };
}

function addressRecord(label: string, raw: Uint8Array): StreamRecord | null {
	const members = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) as Record<string, unknown>;
	const inAddressStream = (stream: string, s: { address: string; version: number; accountId: string; signingKeyFingerprint: string }) =>
		s.address.toLowerCase() === label && isVersion(s.version)
			? { stream, version: s.version, account: s.accountId.toLowerCase(), signer: s.signingKeyFingerprint }
			: null;
	if ('delegationId' in members) {
		const s = parseDelegationStatement(raw);
		if (!s.delegationId || !bytesEqual(canonicaliseDelegation(s), raw)) return null;
		return inAddressStream(`delegation/${s.delegationId}`, s);
	}
	if ('readDelegationId' in members) {
		const s = parseReadDelegationStatement(raw);
		if (!s.readDelegationId || !bytesEqual(canonicaliseReadDelegation(s), raw)) return null;
		return inAddressStream(`read-delegation/${s.readDelegationId}`, s);
	}
	return inAddressStream('directory', parseStatementBytes(raw));
}

function isVersion(v: unknown): v is number {
	return Number.isSafeInteger(v) && (v as number) >= 1;
}
