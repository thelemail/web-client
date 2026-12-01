// @vitest-environment node
import { describe, expect, it } from 'vitest';
import vectors from '../interop/vectors/key-transitions.json';
import { MAX_KEY_TRANSITIONS, MAX_STATEMENT_BYTES, MAX_TRANSITION_PAGE_BYTES, MAX_TRANSITION_PAGE_ENTRIES, parseStatementBytes, parseTransitionPage, StatementParseError } from './statement';
import {
	allTransitions,
	scopedTransitionsHead,
	TransitionContinuityError,
	transitionFrom,
	transitionsComplete,
	transitionsHead
} from './transitions';
import { KeyTransitionError, endorsementPayload, verifyKeyTransition } from './key-transition';
import type { KeyScope } from './statement';

const utf8 = (s: string) => new TextEncoder().encode(s);

describe('key transition commitment agrees with trust', () => {
	it('uses the same limits', () => {
		expect(vectors.maxStatementBytes).toBe(MAX_STATEMENT_BYTES);
		expect(vectors.maxInlineTransitions).toBe(MAX_KEY_TRANSITIONS);
		expect(vectors.maxPageEntries).toBe(MAX_TRANSITION_PAGE_ENTRIES);
		expect(vectors.maxPageBytes).toBe(MAX_TRANSITION_PAGE_BYTES);
	});

	for (const [i, c] of vectors.heads.entries()) {
		it(`head of ${c.transitions?.length ?? 0} transitions (${i})`, async () => {
			const list = (c.transitions ?? []).map((t) => ({
				previousKeyFingerprint: t.previousKeyFingerprint,
				retiredAt: t.retiredAt,
				retiredAtMillis: Date.parse(t.retiredAt),
				signature: new Uint8Array(),
				signatureBase64: t.signature
			}));
			expect(await transitionsHead(list)).toBe(c.head);
		});
	}

	for (const [i, c] of vectors.scopedHeads.entries()) {
		it(`scoped head of ${c.transitions?.length ?? 0} ${c.scope} transitions (${i})`, async () => {
			const list = (c.transitions ?? []).map((t) => ({
				previousKeyFingerprint: t.previousKeyFingerprint,
				retiredAt: t.retiredAt,
				retiredAtMillis: Date.parse(t.retiredAt),
				signature: new Uint8Array(),
				signatureBase64: t.signature
			}));
			expect(await scopedTransitionsHead(c.scope as KeyScope, list)).toBe(c.head);
		});
	}

	for (const c of vectors.pages) {
		it(`pages ${c.name}`, async () => {
			const scope = c.scope as KeyScope;
			const stmt = parseStatementBytes(utf8(c.statement));
			expect(transitionsComplete(stmt)).toBe(c.complete);
			const pages = c.pages.map(parseTransitionPage);
			if (c.valid) {
				const all = await allTransitions(stmt, pages, scope);
				expect(all.map((t) => t.previousKeyFingerprint)).toEqual(c.fingerprints);
			} else {
				await expect(allTransitions(stmt, pages, scope)).rejects.toBeInstanceOf(TransitionContinuityError);
			}
		});
	}

	for (const c of vectors.endorsements) {
		it(`endorsement ${c.name}`, async () => {
			const scope = c.scope as KeyScope;
			expect(new TextDecoder().decode(endorsementPayload(c.accountId, scope, c.newKeyFingerprint, c.previousKeyFingerprint)).length).toBeGreaterThan(0);
			let code = 'ok';
			try {
				await verifyKeyTransition({
					accountId: c.accountId,
					scope,
					newKeyFingerprint: c.newKeyFingerprint,
					previousKeyFingerprint: c.previousKeyFingerprint,
					signature: Uint8Array.from(atob(c.signature), (ch) => ch.charCodeAt(0)),
					previousPublicKeyArmored: c.previousPublicKeyArmored
				});
			} catch (e) {
				code = e instanceof KeyTransitionError ? e.code : 'thrown';
			}
			expect(code).toBe(c.expect);
		});
	}

	for (const c of vectors.parse) {
		it(`rejects ${c.name}`, () => {
			let err: unknown;
			try {
				parseStatementBytes(utf8(c.statement));
			} catch (e) {
				err = e;
			}
			expect(err).toBeInstanceOf(StatementParseError);
			expect((err as StatementParseError).field).toBe(c.field);
		});
	}
});

describe('transitionFrom reads beyond the inline transitions only through verified pages', () => {
	it('finds the oldest endorsement of a paged statement', async () => {
		const paged = vectors.pages.find((c) => c.name === 'classic-paged')!;
		const forged = vectors.pages.find((c) => c.name === 'forged-entry')!;
		const stmt = parseStatementBytes(utf8(paged.statement));
		const oldest = paged.fingerprints![paged.fingerprints!.length - 1];
		expect(await transitionFrom(stmt, oldest)).toBeUndefined();
		expect((await transitionFrom(stmt, oldest, paged.pages))?.previousKeyFingerprint).toBe(oldest);
		const forgedStmt = parseStatementBytes(utf8(forged.statement));
		expect(await transitionFrom(forgedStmt, oldest, forged.pages)).toBeUndefined();
	});
});
