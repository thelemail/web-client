import type { TlogPolicy } from '../directory/tlog/policy';
import { LIMITS, MAX_COUNTER } from '../interop/generated/profile-ids';
import { decodeCanonical, type Json } from '../keystore/productkeys/canonical';
import type { Restriction } from '../keystore/restrictions';
import { malformed, PolicyFailure } from './state';

export const MAX_DOCUMENT_BYTES = 256 << 10;

const DOCUMENT_TYPE = 'thelemail-crypto-policy/v1';
const REQUIRED = ['type', 'critical', 'policyVersion', 'issuedAt', 'registryDigest', 'profiles', 'directory', 'log'] as const;

export interface DirectoryKeyEntry {
	fingerprint: string;
	publicKey: string;
	status: string;
	endorsement: { previousFingerprint: string; signature: string } | null;
}

export interface LogEpoch extends TlogPolicy {
	handoff: string;
}

export interface PolicyDocument {
	policyVersion: number;
	registryDigest: string;
	profiles: Record<string, Restriction>;
	directory: DirectoryKeyEntry[];
	log: LogEpoch[];
}

type Fields = Record<string, Json>;

function object(value: Json | undefined, name: string): Fields {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) throw malformed(`${name} is not an object`);
	return value;
}

function list(value: Json | undefined, name: string): Json[] {
	if (value === null || value === undefined) return [];
	if (!Array.isArray(value)) throw malformed(`${name} is not a list`);
	return value;
}

function text(value: Json | undefined, name: string): string {
	if (value === null || value === undefined) return '';
	if (typeof value !== 'string') throw malformed(`${name} is not a string`);
	return value;
}

function integer(value: Json | undefined, name: string): number {
	if (value === null || value === undefined) return 0;
	if (typeof value !== 'number') throw malformed(`${name} is not a number`);
	return value;
}

function flag(value: Json | undefined, name: string): boolean {
	if (value === null || value === undefined) return false;
	if (typeof value !== 'boolean') throw malformed(`${name} is not a boolean`);
	return value;
}

function isCalendarDate(date: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
	const at = new Date(`${date}T00:00:00Z`);
	return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date);
}

function isWholeSecond(at: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at)) return false;
	const parsed = new Date(at);
	return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === at.replace('Z', '.000Z');
}

function restriction(id: string, value: Json): Restriction {
	if (id === '' || new TextEncoder().encode(id).length > LIMITS.maxProfileIdBytes) throw malformed('profile id length');
	const r = object(value, id);
	const cutoff = (name: string) => {
		const date = text(r[name], name);
		if (date !== '' && !isCalendarDate(date)) throw malformed(`${id} has a malformed cutoff`);
		return date;
	};
	text(r.incidentStatus, 'incidentStatus');
	return {
		create: flag(r.create, 'create'),
		decrypt: flag(r.decrypt, 'decrypt'),
		verify: flag(r.verify, 'verify'),
		newWriteCutoff: cutoff('newWriteCutoff'),
		activeReadCutoff: cutoff('activeReadCutoff')
	};
}

function directoryEntry(value: Json): DirectoryKeyEntry {
	const e = object(value, 'directory key');
	const endorsement = e.endorsement === null || e.endorsement === undefined ? null : object(e.endorsement, 'endorsement');
	return {
		fingerprint: text(e.fingerprint, 'fingerprint'),
		publicKey: text(e.publicKey, 'publicKey'),
		status: text(e.status, 'status'),
		endorsement: endorsement && {
			previousFingerprint: text(endorsement.previousFingerprint, 'previousFingerprint'),
			signature: text(endorsement.signature, 'signature')
		}
	};
}

function witnessSet(set: Fields) {
	return {
		witnessVerifierKeys: list(set.witnessVerifierKeys, 'witnessVerifierKeys').map((key) => text(key, 'witness key')),
		witnessThreshold: integer(set.witnessThreshold, 'witnessThreshold')
	};
}

function logEpoch(value: Json): LogEpoch {
	const e = object(value, 'log epoch');
	const joint = list(e.joint, 'joint').map((set) => witnessSet(object(set, 'joint')));
	return {
		origin: text(e.origin, 'origin'),
		logVerifierKey: text(e.logVerifierKey, 'logVerifierKey'),
		vrfPublicKey: text(e.vrfPublicKey, 'vrfPublicKey'),
		...witnessSet(e),
		maxCosignatureAgeSeconds: integer(e.maxCosignatureAgeSeconds, 'maxCosignatureAgeSeconds'),
		...(joint.length > 0 ? { joint } : {}),
		handoff: text(e.handoff, 'handoff')
	};
}

function decode(raw: Uint8Array): Fields {
	try {
		return decodeCanonical(raw, MAX_DOCUMENT_BYTES);
	} catch (e) {
		throw malformed(e instanceof Error ? e.message : 'document');
	}
}

export function parseDirectory(value: Json): DirectoryKeyEntry[] {
	return list(object(value, 'directory').keys, 'keys').map(directoryEntry);
}

export function parseLog(value: Json): LogEpoch[] {
	return list(object(value, 'log').epochs, 'epochs').map(logEpoch);
}

export function parseDocument(raw: Uint8Array): PolicyDocument {
	const fields = decode(raw);
	for (const name of REQUIRED) {
		if (fields[name] === undefined || fields[name] === null) throw malformed(`missing ${name}`);
	}
	const type = text(fields.type, 'type');
	const critical = list(fields.critical, 'critical').map((name) => text(name, 'critical'));
	const policyVersion = integer(fields.policyVersion, 'policyVersion');
	const issuedAt = text(fields.issuedAt, 'issuedAt');
	const registryDigest = text(fields.registryDigest, 'registryDigest');
	const profiles = object(fields.profiles, 'profiles');
	const directory = parseDirectory(fields.directory);
	const log = parseLog(fields.log);
	if (type !== DOCUMENT_TYPE) throw new PolicyFailure('client_upgrade_required', `document type ${type}`);
	for (const name of critical) {
		if (!Object.hasOwn(fields, name)) throw malformed('critical names an absent field');
		if (!(REQUIRED as readonly string[]).includes(name)) throw new PolicyFailure('client_upgrade_required', `critical field ${name}`);
	}
	if (policyVersion < 1 || policyVersion > MAX_COUNTER) throw malformed('policyVersion is out of range');
	if (!isWholeSecond(issuedAt)) throw malformed('issuedAt is not a whole UTC second');
	if (!/^[0-9a-f]{64}$/.test(registryDigest)) throw malformed('registryDigest is not a lowercase SHA-256');
	const entries = Object.entries(profiles).map(([id, r]) => [id, restriction(id, r)] as const);
	if (entries.length === 0) throw malformed('no profiles');
	return { policyVersion, registryDigest, profiles: Object.fromEntries(entries), directory, log };
}
