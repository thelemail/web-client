// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { bytesFromBase64 } from '../directory/tlog/bytes';
import { linkEpochs } from '../directory/tlog/epochs';
import type { TlogPolicy } from '../directory/tlog/policy';
import { PROFILE_IDS } from '../interop/generated/profile-ids';
import { REGISTRY_DIGEST } from '../interop/generated/profiles';
import vectors from '../interop/vectors/policy.json';
import type { Json } from '../keystore/productkeys/canonical';
import { canCreate, canDecrypt } from '../keystore/registry';
import { liftRestrictions, restrictProfiles } from '../keystore/restrictions';
import { acceptDirectory } from './directory';
import { parseDirectory, parseDocument, parseLog } from './document';
import { levelOf, PolicyFailure, type Marks, type PolicyLevel, type PolicyState } from './state';
import { decodeAnchor, PolicyUpdate } from './update';

const FIXED_NOW = vectors.updates[0].steps[0].nowUnix;

interface Step {
	files: string;
	anchor: string;
	nowUnix: number;
	lost?: boolean;
	reset?: boolean;
	expect: string;
	marks?: Marks;
	levels?: { nowUnix: number; level: PolicyLevel }[];
}

const files = vectors.files as unknown as Record<string, Record<string, string>>;

function anchorNamed(name: string) {
	const a = (vectors.anchors as Record<string, (typeof vectors.anchors)['catch-up']>)[name];
	return decodeAnchor(a, a.directoryKey, a.log);
}

async function codeOf(run: () => unknown): Promise<string> {
	try {
		await run();
		return '';
	} catch (e) {
		if (!(e instanceof PolicyFailure)) throw e;
		return e.code;
	}
}

describe('policy updates agree with trust', () => {
	for (const c of vectors.updates as unknown as { name: string; steps: Step[] }[]) {
		it(c.name, async () => {
			let held: PolicyState | null = null;
			let marks: Marks | null = null;
			for (const [i, step] of c.steps.entries()) {
				if (step.lost || step.reset) held = null;
				if (step.reset) marks = null;
				let update: PolicyUpdate | undefined;
				const code = await codeOf(async () => {
					update = new PolicyUpdate(anchorNamed(step.anchor), held, marks, step.nowUnix);
					while (update.pending) {
						const { path } = update.pending;
						const body = files[step.files][path];
						await (body === undefined ? update.notFound(path) : update.receive(path, bytesFromBase64(body)));
					}
				});
				expect(code, `step ${i}`).toBe(step.expect);
				if (code !== '') continue;
				const { state } = update!.result;
				held = state;
				marks = state.marks;
				if (step.marks) expect(marks, `step ${i}`).toEqual(step.marks);
				for (const { nowUnix, level } of step.levels ?? []) expect(levelOf(state, nowUnix), `${level} at ${nowUnix}`).toBe(level);
			}
		});
	}
});

describe('policy documents agree with trust', () => {
	afterEach(liftRestrictions);

	for (const c of vectors.documents) {
		it(c.name, async () => {
			const ids = [...PROFILE_IDS, 'mail-unknown-v9'];
			const code = await codeOf(() => restrictProfiles(parseDocument(new TextEncoder().encode(c.document)).profiles, () => FIXED_NOW));
			expect(code).toBe(c.expect);
			if (code !== '') return;
			expect(ids.filter(canCreate)).toEqual(c.creates);
			expect(ids.filter(canDecrypt)).toEqual(c.decrypts);
		});
	}
});

describe('directory key chains agree with trust', () => {
	for (const c of vectors.directories) {
		it(c.name, async () => {
			let accepted: unknown;
			const code = await codeOf(async () => {
				accepted = await acceptDirectory(parseDirectory(c.directory as unknown as Json), c.anchor);
			});
			expect(code).toBe(c.expect);
			if (code === '') expect(accepted).toEqual({ active: c.active ?? [], revoked: c.revoked ?? [] });
		});
	}
});

describe('log epochs agree with trust', () => {
	for (const c of vectors.logs) {
		it(c.name, () => {
			const link = () => linkEpochs(parseLog(c.log as unknown as Json), c.anchor as TlogPolicy).map((e) => e.id);
			if (c.ok) expect(link()).toEqual(c.epochs);
			else expect(link).toThrow();
		});
	}
});

it('pins the same profile registry', () => {
	expect(REGISTRY_DIGEST).toBe(vectors.registryDigest);
});
