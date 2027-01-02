import type { SecretBundleUpload } from './convert';
import { b64encode, bytesEqual, sha256 } from './encoding';
import { SECRET_LEN } from './envelope';
import { fail } from './errors';
import type { HeadV2, ProductDescriptor } from './head';
import type { StoredBundle } from './read';
import type { SecretBundleHeader } from './secretBundle';
import { openAuthority, openRootDescriptor, sealAuthority, sealRootDescriptor } from './secretBundle';

export interface ResealedBundles {
	uploads: SecretBundleUpload[];
	hashes: Uint8Array[];
	descriptors: ProductDescriptor[];
}

async function resealRoot(amk: Uint8Array, next: Uint8Array, bundle: Uint8Array, from: SecretBundleHeader, to: SecretBundleHeader, d: ProductDescriptor): Promise<Uint8Array> {
	const root = await openRootDescriptor(amk, bundle, from);
	try {
		if (
			root.product !== d.product ||
			root.productKeyEpoch !== d.productKeyEpoch ||
			root.identityManifestId !== d.identityManifestId ||
			root.identityManifestRevision !== d.identityManifestRevision ||
			!bytesEqual(root.identityManifestHash, d.identityManifestHash)
		) {
			fail('context', 'root descriptor does not match the head');
		}
		return await sealRootDescriptor(next, to, root);
	} finally {
		root.productRoot.fill(0);
	}
}

async function resealAuthority(amk: Uint8Array, next: Uint8Array, bundle: Uint8Array, from: SecretBundleHeader, to: SecretBundleHeader): Promise<Uint8Array> {
	const authority = await openAuthority(amk, bundle, from);
	try {
		return await sealAuthority(next, to, authority);
	} finally {
		authority.secretKey.fill(0);
	}
}

export async function resealBundles(amk: Uint8Array, next: Uint8Array, prev: HeadV2, stored: StoredBundle[]): Promise<ResealedBundles> {
	if (next.length !== SECRET_LEN) fail('malformed', 'amk length');
	if (bytesEqual(amk, next)) fail('context', 'the account master key is unchanged');
	const byHash = new Map<string, StoredBundle>();
	for (const b of stored) byHash.set(b64encode(await sha256(b.bundle)), b);
	const out: ResealedBundles = { uploads: [], hashes: [], descriptors: prev.productDescriptors.map((d) => ({ ...d })) };
	for (const want of prev.bundleDescriptorHashes) {
		const b = byHash.get(b64encode(want));
		if (!b) fail('context', 'a committed bundle is missing');
		const from = { accountId: prev.accountId, amkEpoch: prev.amkEpoch, bundleId: b.bundleId, revision: b.revision };
		const to = { ...from, amkEpoch: prev.amkEpoch + 1, revision: b.revision + 1 };
		const product = out.descriptors.find((d) => d.rootBundleId === b.bundleId && d.rootBundleRevision === b.revision && bytesEqual(d.rootBundleCiphertextHash, want));
		const bundle = product ? await resealRoot(amk, next, b.bundle, from, to, product) : await resealAuthority(amk, next, b.bundle, from, to);
		const hash = await sha256(bundle);
		if (product) {
			product.rootBundleRevision = to.revision;
			product.rootBundleCiphertextHash = hash;
		}
		out.uploads.push({ bundleId: b.bundleId, revision: to.revision, kind: product ? 'product-root' : 'auth-authority', bundle });
		out.hashes.push(hash);
	}
	const authorities = out.uploads.filter((u) => u.kind === 'auth-authority').length;
	if (authorities !== 1 || out.uploads.length !== out.descriptors.length + 1) fail('context', 'committed bundles do not match the head');
	return out;
}
