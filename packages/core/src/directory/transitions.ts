import {
	parseTransitionPage,
	statementKey,
	type DirectoryStatement,
	type KeyScope,
	type StatementKeyTransition,
	type TransitionPage
} from './statement';

const HEAD_DOMAIN = 'thelemail-key-transitions/v1';
const HEAD_DOMAIN_V2 = 'thelemail-key-transitions/v2';

export class TransitionContinuityError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TransitionContinuityError';
	}
}

function entryBytes(t: StatementKeyTransition): Uint8Array {
	return new TextEncoder().encode(
		JSON.stringify({ previousKeyFingerprint: t.previousKeyFingerprint.toLowerCase(), retiredAt: t.retiredAt, signature: t.signatureBase64 })
	);
}

async function sha256(...parts: Uint8Array[]): Promise<Uint8Array> {
	let n = 0;
	for (const p of parts) n += p.byteLength;
	const all = new Uint8Array(n);
	let off = 0;
	for (const p of parts) {
		all.set(p, off);
		off += p.byteLength;
	}
	return new Uint8Array(await crypto.subtle.digest('SHA-256', all));
}

function hex(b: Uint8Array): string {
	return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function transitionsHead(all: StatementKeyTransition[]): Promise<string> {
	return headOver(new TextEncoder().encode(HEAD_DOMAIN), all);
}

export async function scopedTransitionsHead(scope: KeyScope, all: StatementKeyTransition[]): Promise<string> {
	return headOver(new TextEncoder().encode(`${HEAD_DOMAIN_V2}\u0000${scope}`), all);
}

async function headOver(domain: Uint8Array, all: StatementKeyTransition[]): Promise<string> {
	let h = await sha256(domain);
	for (let i = all.length - 1; i >= 0; i--) {
		h = await sha256(h, entryBytes(all[i]));
	}
	return hex(h);
}

export function transitionsComplete(stmt: DirectoryStatement, scope: KeyScope = 'external'): boolean {
	const k = statementKey(stmt, scope);
	return !k || k.keyTransitionCount === 0 || k.keyTransitions.length === k.keyTransitionCount;
}

function sameEntry(a: StatementKeyTransition, b: StatementKeyTransition): boolean {
	const x = entryBytes(a);
	const y = entryBytes(b);
	return x.length === y.length && x.every((v, i) => v === y[i]);
}

export async function allTransitions(
	stmt: DirectoryStatement,
	pages: TransitionPage[],
	scope: KeyScope = 'external'
): Promise<StatementKeyTransition[]> {
	const key = statementKey(stmt, scope);
	if (!key) throw new TransitionContinuityError(`no ${scope} key`);
	if (key.keyTransitionCount === 0) return key.keyTransitions;
	const all = [...key.keyTransitions];
	for (const page of pages) {
		const pageScope = stmt.type === 'v2' ? scope : undefined;
		if (page.scope !== pageScope) throw new TransitionContinuityError(`page scope ${page.scope ?? 'none'}`);
		if (page.total !== key.keyTransitionCount) {
			throw new TransitionContinuityError(`page total ${page.total}, statement ${key.keyTransitionCount}`);
		}
		if (page.offset > all.length) throw new TransitionContinuityError(`gap at ${all.length}`);
		page.keyTransitions.forEach((t, i) => {
			const at = page.offset + i;
			if (at < all.length) {
				if (!sameEntry(all[at], t)) throw new TransitionContinuityError(`entry ${at} differs`);
				return;
			}
			all.push(t);
		});
	}
	if (all.length !== key.keyTransitionCount) {
		throw new TransitionContinuityError(`${all.length} of ${key.keyTransitionCount} transitions`);
	}
	const head = stmt.type === 'v2' ? await scopedTransitionsHead(scope, all) : await transitionsHead(all);
	if (head !== key.keyTransitionsHead) throw new TransitionContinuityError('head');
	return all;
}

export async function transitionFrom(
	stmt: DirectoryStatement,
	previousFingerprint: string,
	pages: string[] = [],
	scope: KeyScope = 'external'
): Promise<StatementKeyTransition | undefined> {
	const want = previousFingerprint.toLowerCase();
	const key = statementKey(stmt, scope);
	if (!key) return undefined;
	const inline = key.keyTransitions.find((t) => t.previousKeyFingerprint === want);
	if (inline || transitionsComplete(stmt, scope) || pages.length === 0) return inline;
	try {
		const all = await allTransitions(stmt, pages.map(parseTransitionPage), scope);
		return all.find((t) => t.previousKeyFingerprint === want);
	} catch {
		return undefined;
	}
}
