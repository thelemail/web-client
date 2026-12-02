export const MAX_STATEMENT_BYTES = 16384;
export const MAX_KEY_TRANSITIONS = 16;
export const MAX_TRANSITION_PAGE_ENTRIES = 128;
export const MAX_TRANSITION_PAGE_BYTES = 1 << 20;

const MAX_VERSION = 2n ** 53n - 1n;

export type StatementErrorKind =
	| 'too_large'
	| 'bom'
	| 'invalid_utf8'
	| 'syntax'
	| 'trailing_data'
	| 'duplicate_key'
	| 'invalid_field'
	| 'unknown_field';

export class StatementParseError extends Error {
	kind: StatementErrorKind;
	field?: string;
	constructor(kind: StatementErrorKind, message: string, field?: string) {
		super(message);
		this.kind = kind;
		this.field = field;
		this.name = 'StatementParseError';
	}
}

export interface StatementKeyTransition {
	previousKeyFingerprint: string;
	retiredAt: string;
	retiredAtMillis: number;
	signature: Uint8Array;
	signatureBase64: string;
}

export const STATEMENT_TYPE_V2 = 'thelemail-directory-statement/v2';

export type KeyScope = 'external' | 'internal-pq';

export const KEY_SCOPES: readonly KeyScope[] = ['external', 'internal-pq'];

export interface StatementKey {
	scope: KeyScope;
	keyAlgorithm: string;
	keyFingerprint: string;
	keyTransitionCount: number;
	keyTransitions: StatementKeyTransition[];
	keyTransitionsHead: string;
}

export interface DirectoryStatement {
	accountId: string;
	address: string;
	issuedAt: string;
	keyAlgorithm: string;
	keyFingerprint: string;
	keyTransitionCount: number;
	keyTransitions: StatementKeyTransition[];
	keyTransitionsHead: string;
	keys: StatementKey[];
	signingKeyFingerprint: string;
	type: 'v1' | 'v2';
	version: number;
}

export function statementKey(stmt: DirectoryStatement, scope: KeyScope): StatementKey | undefined {
	return stmt.keys.find((k) => k.scope === scope);
}

export function postQuantumSinceMillis(stmt: DirectoryStatement): number | undefined {
	const pq = statementKey(stmt, 'internal-pq');
	if (!pq) return undefined;
	let since: number | undefined;
	for (const t of pq.keyTransitions) {
		if (Number.isFinite(t.retiredAtMillis) && (since === undefined || t.retiredAtMillis < since)) since = t.retiredAtMillis;
	}
	return since;
}

const V2_MEMBERS = new Set(['accountId', 'address', 'issuedAt', 'keys', 'signingKeyFingerprint', 'type', 'version']);
const KEY_MEMBERS = new Set(['keyAlgorithm', 'keyFingerprint', 'keyTransitionCount', 'keyTransitions', 'keyTransitionsHead', 'scope']);

type JsonValue =
	| { kind: 'string'; text: string }
	| { kind: 'number'; text: string; integer: boolean }
	| { kind: 'bool' }
	| { kind: 'null' }
	| { kind: 'object'; members: Map<string, JsonValue> }
	| { kind: 'array'; items: JsonValue[] };

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function parseStatementBytes(raw: Uint8Array): DirectoryStatement {
	if (raw.length > MAX_STATEMENT_BYTES) {
		throw new StatementParseError('too_large', `statement is ${raw.length} bytes`);
	}
	if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
		throw new StatementParseError('bom', 'statement starts with a byte order mark');
	}
	let text: string;
	try {
		text = utf8.decode(raw);
	} catch {
		throw new StatementParseError('invalid_utf8', 'statement is not valid UTF-8');
	}
	if (text.length === 0 || text[0] !== '{') {
		throw new StatementParseError('syntax', 'expected an object at offset 0');
	}
	const scanner = new Scanner(text);
	const root = scanner.value();
	if (scanner.pos !== text.length) {
		throw new StatementParseError('trailing_data', `data after the object at offset ${scanner.pos}`);
	}
	return statementFromObject(root);
}

function statementFromObject(root: JsonValue): DirectoryStatement {
	if (root.kind !== 'object') throw new StatementParseError('syntax', 'expected an object');
	if (root.members.has('type')) return statementV2FromObject(root.members);
	if (root.members.has('keys')) throw fieldError('keys', `requires type ${STATEMENT_TYPE_V2}`);
	const external = statementKeyFromMembers(root.members, 'external', '');
	return { ...statementHeader(root.members), ...flatKey(external), keys: [external], type: 'v1' };
}

function statementHeader(members: Map<string, JsonValue>) {
	return {
		accountId: stringMember(members, 'accountId'),
		address: stringMember(members, 'address'),
		signingKeyFingerprint: fingerprintMember(members, 'signingKeyFingerprint'),
		issuedAt: timestampMember(members, 'issuedAt').text,
		version: versionMember(members)
	};
}

function flatKey(k: StatementKey) {
	return {
		keyAlgorithm: k.keyAlgorithm,
		keyFingerprint: k.keyFingerprint,
		keyTransitionCount: k.keyTransitionCount,
		keyTransitions: k.keyTransitions,
		keyTransitionsHead: k.keyTransitionsHead
	};
}

function statementKeyFromMembers(members: Map<string, JsonValue>, scope: KeyScope, prefix: string): StatementKey {
	const at = (name: string) => (prefix ? `${prefix}.${name}` : name);
	const keyAlgorithm = stringMember(members, 'keyAlgorithm', at('keyAlgorithm'));
	const keyFingerprint = fingerprintMember(members, 'keyFingerprint', at('keyFingerprint'));
	const keyTransitions = transitionsMember(members, prefix);
	const { count, head } = transitionCommitment(members, keyTransitions.length, prefix);
	return { scope, keyAlgorithm, keyFingerprint, keyTransitionCount: count, keyTransitions, keyTransitionsHead: head };
}

function onlyMembers(members: Map<string, JsonValue>, allowed: Set<string>, prefix: string): void {
	for (const name of members.keys()) {
		if (!allowed.has(name)) {
			const field = prefix ? `${prefix}.${name}` : name;
			throw new StatementParseError('unknown_field', `${field} is not a statement field`, field);
		}
	}
}

function statementV2FromObject(members: Map<string, JsonValue>): DirectoryStatement {
	if (stringMember(members, 'type') !== STATEMENT_TYPE_V2) throw fieldError('type', `is not ${STATEMENT_TYPE_V2}`);
	onlyMembers(members, V2_MEMBERS, '');
	const header = statementHeader(members);
	const list = members.get('keys');
	if (!list) throw fieldError('keys', 'is missing');
	if (list.kind !== 'array') throw fieldError('keys', 'is not an array');
	if (list.items.length < 1 || list.items.length > KEY_SCOPES.length) {
		throw fieldError('keys', `must hold 1 to ${KEY_SCOPES.length} elements`);
	}
	const keys: StatementKey[] = [];
	const seen = new Set<string>();
	list.items.forEach((item, i) => {
		const prefix = `keys[${i}]`;
		if (item.kind !== 'object') throw fieldError(prefix, 'is not an object');
		onlyMembers(item.members, KEY_MEMBERS, prefix);
		const scope = stringMember(item.members, 'scope', `${prefix}.scope`);
		if (!(KEY_SCOPES as readonly string[]).includes(scope)) throw fieldError(`${prefix}.scope`, 'is not a known scope');
		if (i > 0 && scope <= keys[i - 1].scope) throw fieldError(`${prefix}.scope`, 'is duplicated or out of order');
		const key = statementKeyFromMembers(item.members, scope as KeyScope, prefix);
		if (seen.has(key.keyFingerprint)) throw fieldError(`${prefix}.keyFingerprint`, 'is bound to another scope');
		seen.add(key.keyFingerprint);
		keys.push(key);
	});
	if (keys[0].scope !== 'external') throw fieldError('keys', 'has no external key');
	return { ...header, ...flatKey(keys[0]), keys, type: 'v2' };
}

function fieldError(field: string, problem: string): StatementParseError {
	return new StatementParseError('invalid_field', `${field} ${problem}`, field);
}

function stringMember(members: Map<string, JsonValue>, name: string, path = name): string {
	const v = members.get(name);
	if (!v) throw fieldError(path, 'is missing');
	if (v.kind !== 'string') throw fieldError(path, 'is not a string');
	return v.text;
}

function fingerprintMember(members: Map<string, JsonValue>, name: string, path = name): string {
	const s = stringMember(members, name, path);
	if (!isFingerprintHex(s)) throw fieldError(path, 'is not lowercase hex of 40 or 64 characters');
	return s;
}

function timestampMember(
	members: Map<string, JsonValue>,
	name: string,
	path = name
): { text: string; millis: number } {
	const s = stringMember(members, name, path);
	const millis = parseTimestamp(s);
	if (millis === null) throw fieldError(path, 'is not an RFC 3339 UTC time in whole seconds');
	return { text: s, millis };
}

function versionMember(members: Map<string, JsonValue>): number {
	const v = members.get('version');
	if (!v) throw fieldError('version', 'is missing');
	if (v.kind !== 'number' || !v.integer) throw fieldError('version', 'is not an integer');
	const n = BigInt(v.text);
	if (n < 1n || n > MAX_VERSION) throw fieldError('version', 'is out of range');
	return Number(n);
}

function transitionCommitment(
	members: Map<string, JsonValue>,
	inline: number,
	prefix = ''
): { count: number; head: string } {
	const at = (name: string) => (prefix ? `${prefix}.${name}` : name);
	const count = members.get('keyTransitionCount');
	const head = members.get('keyTransitionsHead');
	if (!count && !head) return { count: 0, head: '' };
	if (!count) throw fieldError(at('keyTransitionCount'), 'is missing');
	if (!head) throw fieldError(at('keyTransitionsHead'), 'is missing');
	if (count.kind !== 'number' || !count.integer) throw fieldError(at('keyTransitionCount'), 'is not an integer');
	const n = BigInt(count.text);
	if (n < 1n || n > MAX_VERSION) throw fieldError(at('keyTransitionCount'), 'is out of range');
	if (inline < 1 || BigInt(inline) > n) {
		throw fieldError(at('keyTransitions'), 'must hold the newest transitions of keyTransitionCount');
	}
	const text = stringMember(members, 'keyTransitionsHead', at('keyTransitionsHead'));
	if (!/^[0-9a-f]{64}$/.test(text)) throw fieldError(at('keyTransitionsHead'), 'is not lowercase hex of 64 characters');
	return { count: Number(n), head: text };
}

function parseTransitionEntry(item: JsonValue, prefix: string): StatementKeyTransition {
	if (item.kind !== 'object') throw fieldError(prefix, 'is not an object');
	const previousKeyFingerprint = fingerprintMember(item.members, 'previousKeyFingerprint', `${prefix}.previousKeyFingerprint`);
	const retiredAt = timestampMember(item.members, 'retiredAt', `${prefix}.retiredAt`);
	const signatureBase64 = stringMember(item.members, 'signature', `${prefix}.signature`);
	const signature = decodeStrictBase64(signatureBase64);
	if (!signature) throw fieldError(`${prefix}.signature`, 'is not standard base64');
	return { previousKeyFingerprint, retiredAt: retiredAt.text, retiredAtMillis: retiredAt.millis, signature, signatureBase64 };
}

function transitionsMember(members: Map<string, JsonValue>, prefix = ''): StatementKeyTransition[] {
	const field = prefix ? `${prefix}.keyTransitions` : 'keyTransitions';
	const v = members.get('keyTransitions');
	if (!v) return [];
	if (v.kind !== 'array') throw fieldError(field, 'is not an array');
	if (v.items.length < 1 || v.items.length > MAX_KEY_TRANSITIONS) {
		throw fieldError(field, `must hold 1 to ${MAX_KEY_TRANSITIONS} elements`);
	}
	return v.items.map((item, i) => parseTransitionEntry(item, `${field}[${i}]`));
}

export interface TransitionPage {
	keyTransitions: StatementKeyTransition[];
	offset: number;
	scope?: KeyScope;
	total: number;
}

function smallInteger(v: JsonValue | undefined, field: string, min: number): number {
	if (!v) throw fieldError(field, 'is missing');
	if (v.kind !== 'number' || !v.integer) throw fieldError(field, 'is not an integer');
	const n = BigInt(v.text);
	if (n < BigInt(min) || n > MAX_VERSION) throw fieldError(field, 'is out of range');
	return Number(n);
}

export function parseTransitionPage(raw: string): TransitionPage {
	if (new TextEncoder().encode(raw).length > MAX_TRANSITION_PAGE_BYTES) {
		throw new StatementParseError('too_large', 'transition page is too large');
	}
	const scanner = new Scanner(raw);
	const root = scanner.value();
	if (scanner.pos !== raw.length) throw new StatementParseError('trailing_data', 'data after the page');
	if (root.kind !== 'object') throw new StatementParseError('syntax', 'expected an object');
	for (const key of root.members.keys()) {
		if (key !== 'keyTransitions' && key !== 'offset' && key !== 'scope' && key !== 'total') throw fieldError(key, 'is not a page field');
	}
	let scope: KeyScope | undefined;
	if (root.members.has('scope')) {
		const value = stringMember(root.members, 'scope');
		if (!(KEY_SCOPES as readonly string[]).includes(value)) throw fieldError('scope', 'is not a known scope');
		scope = value as KeyScope;
	}
	const list = root.members.get('keyTransitions');
	if (!list || list.kind !== 'array') throw fieldError('keyTransitions', 'is not an array');
	if (list.items.length < 1 || list.items.length > MAX_TRANSITION_PAGE_ENTRIES) {
		throw fieldError('keyTransitions', `must hold 1 to ${MAX_TRANSITION_PAGE_ENTRIES} elements`);
	}
	const offset = smallInteger(root.members.get('offset'), 'offset', 0);
	const total = smallInteger(root.members.get('total'), 'total', 1);
	if (offset + list.items.length > total) throw fieldError('offset', 'runs past total');
	return { keyTransitions: list.items.map((item, i) => parseTransitionEntry(item, `keyTransitions[${i}]`)), offset, scope, total };
}

export function isFingerprintHex(s: string): boolean {
	return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(s);
}

const TIMESTAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

export function parseTimestamp(s: string): number | null {
	const m = TIMESTAMP.exec(s);
	if (!m) return null;
	const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
	if (month < 1 || month > 12) return null;
	if (day < 1 || day > daysInMonth(year, month)) return null;
	if (hour > 23 || minute > 59 || second > 59) return null;
	const d = new Date(0);
	d.setUTCFullYear(year, month - 1, day);
	d.setUTCHours(hour, minute, second, 0);
	return d.getTime();
}

function daysInMonth(year: number, month: number): number {
	if (month === 2) {
		const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
		return leap ? 29 : 28;
	}
	return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

const BASE64 = /^[A-Za-z0-9+/=]+$/;

export function decodeStrictBase64(s: string): Uint8Array | null {
	if (s.length === 0 || s.length % 4 !== 0 || !BASE64.test(s)) return null;
	let bin: string;
	try {
		bin = atob(s);
	} catch {
		return null;
	}
	if (bin.length === 0 || btoa(bin) !== s) return null;
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

class Scanner {
	pos = 0;
	constructor(private readonly s: string) {}

	private syntax(what: string): StatementParseError {
		return new StatementParseError('syntax', `${what} at offset ${this.pos}`);
	}

	private skipSpace(): void {
		while (this.pos < this.s.length) {
			const c = this.s[this.pos];
			if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') return;
			this.pos++;
		}
	}

	value(): JsonValue {
		if (this.pos >= this.s.length) throw this.syntax('unexpected end');
		const c = this.s[this.pos];
		if (c === '{') return this.object();
		if (c === '[') return this.array();
		if (c === '"') return { kind: 'string', text: this.str() };
		if (c === '-' || (c >= '0' && c <= '9')) return this.number();
		if (c === 't') return this.literal('true', { kind: 'bool' });
		if (c === 'f') return this.literal('false', { kind: 'bool' });
		if (c === 'n') return this.literal('null', { kind: 'null' });
		throw this.syntax('unexpected character');
	}

	private object(): JsonValue {
		this.pos++;
		const members = new Map<string, JsonValue>();
		this.skipSpace();
		if (this.s[this.pos] === '}') {
			this.pos++;
			return { kind: 'object', members };
		}
		for (;;) {
			this.skipSpace();
			if (this.s[this.pos] !== '"') throw this.syntax('expected a key');
			const keyAt = this.pos;
			const key = this.str();
			if (members.has(key)) {
				throw new StatementParseError(
					'duplicate_key',
					`${JSON.stringify(key)} at offset ${keyAt} appears twice`
				);
			}
			this.skipSpace();
			if (this.s[this.pos] !== ':') throw this.syntax('expected a colon');
			this.pos++;
			this.skipSpace();
			members.set(key, this.value());
			this.skipSpace();
			if (this.pos >= this.s.length) throw this.syntax('unterminated object');
			const c = this.s[this.pos];
			if (c === ',') {
				this.pos++;
			} else if (c === '}') {
				this.pos++;
				return { kind: 'object', members };
			} else {
				throw this.syntax('expected a comma or closing brace');
			}
		}
	}

	private array(): JsonValue {
		this.pos++;
		const items: JsonValue[] = [];
		this.skipSpace();
		if (this.s[this.pos] === ']') {
			this.pos++;
			return { kind: 'array', items };
		}
		for (;;) {
			this.skipSpace();
			items.push(this.value());
			this.skipSpace();
			if (this.pos >= this.s.length) throw this.syntax('unterminated array');
			const c = this.s[this.pos];
			if (c === ',') {
				this.pos++;
			} else if (c === ']') {
				this.pos++;
				return { kind: 'array', items };
			} else {
				throw this.syntax('expected a comma or closing bracket');
			}
		}
	}

	private literal(word: string, v: JsonValue): JsonValue {
		if (this.s.slice(this.pos, this.pos + word.length) !== word) throw this.syntax('invalid literal');
		this.pos += word.length;
		return v;
	}

	private digits(): number {
		let n = 0;
		while (this.pos < this.s.length && this.s[this.pos] >= '0' && this.s[this.pos] <= '9') {
			this.pos++;
			n++;
		}
		return n;
	}

	private number(): JsonValue {
		const start = this.pos;
		let integer = true;
		if (this.s[this.pos] === '-') this.pos++;
		if (this.pos >= this.s.length) throw this.syntax('invalid number');
		const c = this.s[this.pos];
		if (c === '0') {
			this.pos++;
		} else if (c >= '1' && c <= '9') {
			this.digits();
		} else {
			throw this.syntax('invalid number');
		}
		if (this.s[this.pos] === '.') {
			integer = false;
			this.pos++;
			if (this.digits() === 0) throw this.syntax('invalid fraction');
		}
		if (this.s[this.pos] === 'e' || this.s[this.pos] === 'E') {
			integer = false;
			this.pos++;
			if (this.s[this.pos] === '+' || this.s[this.pos] === '-') this.pos++;
			if (this.digits() === 0) throw this.syntax('invalid exponent');
		}
		return { kind: 'number', text: this.s.slice(start, this.pos), integer };
	}

	private str(): string {
		this.pos++;
		let out = '';
		for (;;) {
			if (this.pos >= this.s.length) throw this.syntax('unterminated string');
			const c = this.s[this.pos];
			if (c === '"') {
				this.pos++;
				return out;
			}
			if (c.charCodeAt(0) < 0x20) throw this.syntax('control character in string');
			if (c === '\\') {
				out += this.escape();
				continue;
			}
			out += c;
			this.pos++;
		}
	}

	private escape(): string {
		this.pos++;
		if (this.pos >= this.s.length) throw this.syntax('unterminated escape');
		const c = this.s[this.pos];
		this.pos++;
		switch (c) {
			case '"':
				return '"';
			case '\\':
				return '\\';
			case '/':
				return '/';
			case 'b':
				return '\b';
			case 'f':
				return '\f';
			case 'n':
				return '\n';
			case 'r':
				return '\r';
			case 't':
				return '\t';
			case 'u':
				break;
			default:
				throw this.syntax('invalid escape');
		}
		const unit = this.hex4();
		if (unit === null) throw this.syntax('invalid unicode escape');
		if (unit >= 0xd800 && unit <= 0xdbff) {
			if (this.s[this.pos] !== '\\' || this.s[this.pos + 1] !== 'u') {
				throw this.syntax('unpaired surrogate');
			}
			this.pos += 2;
			const low = this.hex4();
			if (low === null || low < 0xdc00 || low > 0xdfff) throw this.syntax('unpaired surrogate');
			return String.fromCharCode(unit, low);
		}
		if (unit >= 0xdc00 && unit <= 0xdfff) throw this.syntax('unpaired surrogate');
		return String.fromCharCode(unit);
	}

	private hex4(): number | null {
		const h = this.s.slice(this.pos, this.pos + 4);
		if (!/^[0-9a-fA-F]{4}$/.test(h)) return null;
		this.pos += 4;
		return parseInt(h, 16);
	}
}
