import { parseTransitionPage, type DirectoryStatement, type StatementKeyTransition, type TransitionPage } from './statement';

const HEAD_DOMAIN = 'thelemail-key-transitions/v1';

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
	let h = await sha256(new TextEncoder().encode(HEAD_DOMAIN));
	for (let i = all.length - 1; i >= 0; i--) {
		h = await sha256(h, entryBytes(all[i]));
	}
	return hex(h);
}

export function transitionsComplete(stmt: DirectoryStatement): boolean {
	return stmt.keyTransitionCount === 0 || stmt.keyTransitions.length === stmt.keyTransitionCount;
}

function sameEntry(a: StatementKeyTransition, b: StatementKeyTransition): boolean {
	const x = entryBytes(a);
	const y = entryBytes(b);
	return x.length === y.length && x.every((v, i) => v === y[i]);
}

export async function allTransitions(stmt: DirectoryStatement, pages: TransitionPage[]): Promise<StatementKeyTransition[]> {
	if (stmt.keyTransitionCount === 0) return stmt.keyTransitions;
	const all = [...stmt.keyTransitions];
	for (const page of pages) {
		if (page.total !== stmt.keyTransitionCount) {
			throw new TransitionContinuityError(`page total ${page.total}, statement ${stmt.keyTransitionCount}`);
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
	if (all.length !== stmt.keyTransitionCount) {
		throw new TransitionContinuityError(`${all.length} of ${stmt.keyTransitionCount} transitions`);
	}
	if ((await transitionsHead(all)) !== stmt.keyTransitionsHead) throw new TransitionContinuityError('head');
	return all;
}

export async function transitionFrom(
	stmt: DirectoryStatement,
	previousFingerprint: string,
	pages: string[] = []
): Promise<StatementKeyTransition | undefined> {
	const want = previousFingerprint.toLowerCase();
	const inline = stmt.keyTransitions.find((t) => t.previousKeyFingerprint === want);
	if (inline || transitionsComplete(stmt) || pages.length === 0) return inline;
	try {
		const all = await allTransitions(stmt, pages.map(parseTransitionPage));
		return all.find((t) => t.previousKeyFingerprint === want);
	} catch {
		return undefined;
	}
}
