import { b64encode, sha256 } from './encoding';
import { fail, ProductKeysError } from './errors';
import { parseHeadV2, verifyHeadMac } from './head';
import type { StoredBundle } from './read';
import { openAuthority, openRootDescriptor } from './secretBundle';

export async function verifyCommittedSecrets(amk: Uint8Array, accountId: string, raw: Uint8Array, mac: Uint8Array, bundles: StoredBundle[]): Promise<void> {
	await verifyHeadMac(amk, accountId, raw, mac);
	const head = parseHeadV2(raw);
	if (head.accountId !== accountId) fail('context', 'head belongs to another account');
	const byHash = new Map<string, StoredBundle>();
	for (const b of bundles) byHash.set(b64encode(await sha256(b.bundle)), b);
	for (const want of head.bundleDescriptorHashes) {
		const b = byHash.get(b64encode(want));
		if (!b) fail('context', 'a committed bundle is missing');
		const header = { accountId, amkEpoch: head.amkEpoch, bundleId: b.bundleId, revision: b.revision };
		try {
			(await openRootDescriptor(amk, b.bundle, header)).productRoot.fill(0);
		} catch (err) {
			if (!(err instanceof ProductKeysError) || err.code !== 'context') throw err;
			(await openAuthority(amk, b.bundle, header)).secretKey.fill(0);
		}
	}
}
