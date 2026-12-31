// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { effectsOf } from '../credential/statement';
import { verifyCommittedSecrets } from './committedSecrets';
import { verifySuccessor } from './headVerify';
import { parseDataManifest, parseDelegation, parseIdentityManifest } from './manifests';
import { parsePublicKey } from './pgp';
import type { Availability } from './productBundle';
import { readProductKeys } from './read';
import type { SuccessorOutput } from './successor';
import { buildSuccessor } from './successor';
import type { Stored } from './successor.fixture';
import { accountId, apply, converted, grant, historyOf, mailKey, readOf, successorInput } from './successor.fixture';

async function chained(prev: Stored, next: SuccessorOutput) {
	const authority = await parsePublicKey(prev.authorityKey);
	return verifySuccessor(prev.raw, next.activation.head, { authority: next.activation.authoritySignature, legacy: null, transition: null }, authority, authority, 1);
}

describe('successor heads', () => {
	it('builds nothing while the account is unchanged', async () => {
		const c = await converted();
		expect(await buildSuccessor(successorInput(c, c.store))).toBeNull();
	});

	it('commits a password change in a head-only successor', async () => {
		const c = await converted();
		const scope = { ...c.input.scope, stateRevision: 1, authEpoch: 3 };
		const next = await buildSuccessor(successorInput(c, c.store, { scope, credentialHashes: [new Uint8Array(32).fill(9)], sessionEpoch: 5 }));
		expect(next).not.toBeNull();
		expect(next!.productBundles).toHaveLength(0);
		expect(next!.secretBundles).toHaveLength(0);
		expect(next!.activation.delegations).toHaveLength(0);
		const head = await chained(c.store, next!);
		expect(head).toMatchObject({ stateRevision: 2, authEpoch: 3, observedSessionEpoch: 5 });
		expect(head.credentialDescriptorHashes).toEqual([new Uint8Array(32).fill(9)]);
		const after = apply(c.store, next!);
		await expect(readProductKeys(readOf(after, c.input.amk, c.keys.map((k) => k.toPublic())))).resolves.toMatchObject({ stateRevision: 2 });
		expect(await buildSuccessor(successorInput(c, after, { scope: { ...scope, stateRevision: 2 }, credentialHashes: [new Uint8Array(32).fill(9)], sessionEpoch: 5 }))).toBeNull();
	});

	it('moves the mail delegation, bundle and data manifest to a rotated key', async () => {
		const c = await converted();
		const keys = [...c.keys, await mailKey(3)];
		const history = await historyOf(keys);
		const next = await buildSuccessor(
			successorInput(c, c.store, {
				scope: { ...c.input.scope, stateRevision: 1, activeKeyEpoch: 3, historyEventCount: 5 },
				history,
				availability: new Map(history.map((h) => [h.keyId, 'available' as Availability])),
				accountKeys: keys.map((k, i) => ({ armoredEncrypted: k.armor(), isCurrent: i === keys.length - 1 }))
			})
		);
		const head = await chained(c.store, next!);
		expect(head.currentSigningKeyId).toBe(history[2].keyId);
		const delegation = parseDelegation(next!.activation.delegations[0].record);
		expect(delegation).toMatchObject({ signingKeyId: history[2].keyId, delegationRevision: 2 });
		expect(parseIdentityManifest(next!.identityManifests[0].record).revision).toBe(2);
		expect(next!.secretBundles).toEqual([expect.objectContaining({ kind: 'product-root', revision: 2 })]);
		expect(parseDataManifest(next!.dataManifests[0].record)).toMatchObject({ revision: 2, signerKeyId: history[2].keyId, delegationRevision: 2 });
		const after = apply(c.store, next!);
		const result = await readProductKeys(readOf(after, c.input.amk, keys.map((k) => k.toPublic())));
		const app = result.products.find((p) => p.product === 'app')!;
		expect(app.entries.filter((e) => e.purpose === 'mail.identity').map((e) => e.keyId).sort()).toEqual(history.map((h) => h.keyId).sort());
		expect(app.dataManifestPages).toBe(1);
	});

	it('rebuilds the mail bundle for a new alias key without a new delegation', async () => {
		const c = await converted();
		const next = await buildSuccessor(successorInput(c, c.store, { aliasKeys: [await grant(c.keys[1], 2)] }));
		expect(next!.activation.delegations).toHaveLength(0);
		expect(next!.dataManifests).toHaveLength(0);
		expect(next!.identityManifests).toHaveLength(1);
		await chained(c.store, next!);
		const after = apply(c.store, next!);
		const result = await readProductKeys(readOf(after, c.input.amk, c.keys.map((k) => k.toPublic())));
		expect(result.products.find((p) => p.product === 'app')!.entries.find((e) => e.purpose === 'mail.alias')).toMatchObject({ keyEpoch: 2 });
	});

	it('projects a credential migration into the next head', async () => {
		const c = await converted();
		const migration = {
			id: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4',
			sourceCredential: c.input.credentialHashes[0],
			targetCredential: new Uint8Array(32).fill(9),
			sourceSlot: c.input.slotHashes[0],
			targetSlot: new Uint8Array(32).fill(8),
			effects: effectsOf('password_change')
		};
		const next = await buildSuccessor(successorInput(c, c.store, { migration }));
		expect(next).toMatchObject({ secretBundles: [], productBundles: [], identityManifests: [], dataManifests: [] });
		const head = await chained(c.store, next!);
		expect(head).toMatchObject({ stateRevision: 2, authEpoch: c.input.scope.authEpoch + 1, observedSessionEpoch: c.input.sessionEpoch + 1, migrationId: migration.id });
		expect(head.credentialDescriptorHashes).toEqual([migration.targetCredential]);
		expect(head.slotDescriptorHashes).toEqual([migration.targetSlot]);
		const after = apply(c.store, next!);
		const scope = { ...c.input.scope, stateRevision: 2, authEpoch: c.input.scope.authEpoch + 1 };
		const settled = { scope, sessionEpoch: c.input.sessionEpoch + 1, credentialHashes: [migration.targetCredential], slotHashes: [migration.targetSlot] };
		expect(await buildSuccessor(successorInput(c, after, settled))).toBeNull();
	});

	it('refuses a credential migration over a head that is behind or another source', async () => {
		const c = await converted();
		const migration = { id: '0c7f0a0e-2f0c-4a53-8a57-6d3ce5a1b0f4', sourceCredential: c.input.credentialHashes[0], targetCredential: new Uint8Array(32).fill(9), sourceSlot: c.input.slotHashes[0], targetSlot: new Uint8Array(32).fill(8), effects: effectsOf('opaque_reregister') };
		await expect(buildSuccessor(successorInput(c, c.store, { migration, aliasKeys: [await grant(c.keys[1], 2)] }))).rejects.toMatchObject({ code: 'behind' });
		await expect(buildSuccessor(successorInput(c, c.store, { migration: { ...migration, sourceCredential: new Uint8Array(32).fill(5) } }))).rejects.toMatchObject({ code: 'context' });
	});

	it('opens every secret a head commits to, and nothing less', async () => {
		const { input, store } = await converted();
		const check = (amk: Uint8Array, mac: Uint8Array, bundles: typeof store.secretBundles) => verifyCommittedSecrets(amk, accountId, store.raw, mac, bundles);
		await expect(check(input.amk, store.mac, store.secretBundles)).resolves.toBeUndefined();
		for (let i = 0; i < store.secretBundles.length; i++) {
			await expect(check(input.amk, store.mac, store.secretBundles.filter((_, n) => n !== i))).rejects.toMatchObject({ code: 'context' });
			const damaged = store.secretBundles.map((b, n) => (n === i ? { ...b, bundle: b.bundle.map((x, at) => (at === b.bundle.length - 1 ? x ^ 1 : x)) } : b));
			await expect(check(input.amk, store.mac, damaged)).rejects.toMatchObject({ code: 'context' });
		}
		await expect(check(new Uint8Array(32), store.mac, store.secretBundles)).rejects.toMatchObject({ code: 'signature' });
		await expect(check(input.amk, new Uint8Array(32), store.secretBundles)).rejects.toMatchObject({ code: 'signature' });
	});

	it('refuses a head under another master key or a moved revision', async () => {
		const c = await converted();
		await expect(buildSuccessor(successorInput(c, c.store, { amk: crypto.getRandomValues(new Uint8Array(32)) }))).rejects.toMatchObject({ code: 'signature' });
		await expect(buildSuccessor(successorInput(c, c.store, { scope: { ...c.input.scope, stateRevision: 7 } }))).rejects.toMatchObject({ code: 'context' });
		await expect(buildSuccessor(successorInput(c, c.store, { scope: { ...c.input.scope, stateRevision: 1, amkEpoch: 2 } }))).rejects.toMatchObject({ code: 'context' });
	});
});
