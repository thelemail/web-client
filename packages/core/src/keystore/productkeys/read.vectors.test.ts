// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import readRaw from '../../interop/vectors/product-keys-read-v1.json?raw';
import bootstrapRaw from '../../interop/vectors/product-keys-bootstrap-v1.json?raw';
import successorRaw from '../../interop/vectors/product-keys-successor-v1.json?raw';
import { utf8 } from './canonical';
import { mailProfile, stripUserIds } from './convert';
import { b64decode, sha256 } from './encoding';
import { ProductKeysError } from './errors';
import type { Product } from './productBundle';
import type { ReadInput, StoredBundle } from './read';
import { readProductKeys } from './read';

const FILES = [
	{ name: 'product key read vectors', raw: readRaw, digest: 'ba71af45ec0ee3e1c18e1d35ce075f1d45b6a079afface8912edb13e8ec0a754' },
	{ name: 'successor heads built by trust', raw: successorRaw, digest: '351cfa23862e112bb647304474bcb12dbe8f63bb82973772c0fbc90524feac5b' },
	{ name: 'first heads built by trust', raw: bootstrapRaw, digest: '4fc99c2838d9fd8e7902f6682b49003bc048df34a81fbf0ecbb4e67ec767aa5a' }
];

interface BundleJSON {
	bundleId: string;
	revision: number;
	bundle: string;
}

interface SignedJSON {
	record: string;
	signature: string;
}

interface InputJSON {
	accountId: string;
	amk: string;
	keyPassword: string;
	mailKeys: string[];
	authorityKey: string;
	head: {
		raw: string;
		mac: string;
		previousHeadHash: string | null;
		authoritySignature: string | null;
		legacySignature: string | null;
		transitionSignature: string | null;
	};
	secretBundles: BundleJSON[];
	products: {
		product: Product;
		identityManifest: SignedJSON;
		delegation: SignedJSON & { signingPublicKey: string };
		dataManifest: SignedJSON[];
		bundles: BundleJSON[];
	}[];
}

interface Case {
	name: string;
	mode: 'full' | 'products';
	input: InputJSON;
	result?: unknown;
	error?: string;
}

interface AliasDigest {
	name: string;
	publicKey: string;
	profileId: string;
	digest: string;
}

const bytesOrNull = (s: string | null) => (s === null ? null : b64decode(s));
const bundles = (bs: BundleJSON[]): StoredBundle[] =>
	bs.map((b) => ({
		bundleId: b.bundleId,
		revision: b.revision,
		bundle: utf8(b.bundle)
	}));
const signed = (s: SignedJSON) => ({
	record: utf8(s.record),
	signature: b64decode(s.signature)
});

async function toInput(i: InputJSON): Promise<ReadInput> {
	return {
		accountId: i.accountId,
		amk: b64decode(i.amk),
		keyPassword: i.keyPassword,
		mailKeys: await Promise.all(i.mailKeys.map((k) => openpgp.readKey({ binaryKey: b64decode(k) }))),
		authorityKey: b64decode(i.authorityKey),
		head: {
			raw: utf8(i.head.raw),
			mac: b64decode(i.head.mac),
			previousHeadHash: bytesOrNull(i.head.previousHeadHash),
			authority: bytesOrNull(i.head.authoritySignature),
			legacy: bytesOrNull(i.head.legacySignature),
			transition: bytesOrNull(i.head.transitionSignature)
		},
		secretBundles: bundles(i.secretBundles),
		products: i.products.map((p) => ({
			product: p.product,
			identityManifest: signed(p.identityManifest),
			delegation: {
				...signed(p.delegation),
				signingPublicKey: b64decode(p.delegation.signingPublicKey)
			},
			dataManifest: p.dataManifest.map(signed),
			bundles: bundles(p.bundles)
		}))
	};
}

for (const f of FILES) {
	const file = JSON.parse(f.raw) as { version: number; cases: Case[]; aliasDigests?: AliasDigest[] };

	describe(f.name, () => {
		it('is the file trust pins', async () => {
			const sum = await sha256(utf8(f.raw));
			expect(Array.from(sum, (b) => b.toString(16).padStart(2, '0')).join('')).toBe(f.digest);
			expect(file.cases.filter((c) => c.mode === 'full').length).toBeGreaterThan(0);
		});

		for (const c of file.cases.filter((x) => x.mode === 'full')) {
			it(c.name, async () => {
				const run = readProductKeys(await toInput(c.input));
				if (c.error) {
					await expect(run).rejects.toBeInstanceOf(ProductKeysError);
					await expect(run).rejects.toMatchObject({ code: c.error });
					return;
				}
				expect(await run).toEqual(c.result);
			});
		}

		for (const d of file.aliasDigests ?? []) {
			it(`strips ${d.name} like trust`, async () => {
				const key = await openpgp.readKey({ binaryKey: b64decode(d.publicKey) });
				expect(await sha256(stripUserIds(key))).toEqual(b64decode(d.digest));
				expect(mailProfile(key)).toBe(d.profileId);
			});
		}
	});
}
