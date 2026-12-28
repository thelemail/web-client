import { isFingerprintHex } from './statement';

const RECORD_TYPE = 'thelemail-account-state/v1';
const EVENT_ACTIVATED = 'activated';
const FIELDS = [
	'accountId',
	'eventType',
	'headHash',
	'policyVersion',
	'previousHeadHash',
	'signingKeyFingerprint',
	'stateRevision',
	'transitionId',
	'type'
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const HASH = /^[0-9a-f]{64}$/;

export interface AccountStateRecord {
	accountId: string;
	headHash: string;
	policyVersion: number;
	previousHeadHash: string | null;
	signingKeyFingerprint: string;
	stateRevision: number;
	transitionId: string;
}

export function accountStateLabel(accountId: string): string {
	return `account-state/${accountId.toLowerCase()}`;
}

export function parseAccountState(raw: Uint8Array): AccountStateRecord | null {
	let text: string;
	let o: Record<string, unknown>;
	try {
		text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
		o = JSON.parse(text);
	} catch {
		return null;
	}
	if (!o || typeof o !== 'object' || Object.keys(o).length !== FIELDS.length) return null;
	if (JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, o[k]]))) !== text) return null;
	const matches = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v);
	const counter = (v: unknown, min: number) => Number.isSafeInteger(v) && (v as number) >= min;
	const valid =
		o.type === RECORD_TYPE &&
		o.eventType === EVENT_ACTIVATED &&
		matches(o.accountId, UUID) &&
		o.accountId !== NIL_UUID &&
		matches(o.transitionId, UUID) &&
		o.transitionId !== NIL_UUID &&
		matches(o.headHash, HASH) &&
		(o.previousHeadHash === null || matches(o.previousHeadHash, HASH)) &&
		typeof o.signingKeyFingerprint === 'string' &&
		isFingerprintHex(o.signingKeyFingerprint) &&
		counter(o.stateRevision, 1) &&
		counter(o.policyVersion, 0);
	return valid ? (o as unknown as AccountStateRecord) : null;
}
