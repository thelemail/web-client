import * as openpgp from 'openpgp';
import type {
	PrepareProductKeysArgs,
	PrepareProductKeysResponse,
	PrepareSuccessorHeadArgs,
	PrepareSuccessorHeadResponse,
	ReadProductKeysArgs,
	ReadProductKeysResponse,
	SealProductHandoffArgs,
	SealProductHandoffResponse,
	SuccessorState
} from '../protocol';
import { requireNoHeadMark } from '../headmarks/store';
import { sealHandoff } from '../handoff/envelope';
import { parseGrant } from '../handoff/wire';
import type { HistoryKey } from '../productkeys/convert';
import { buildConversion, historyKeys, verifyHistory } from '../productkeys/convert';
import { bytesEqual, keyScopeId, sha256 } from '../productkeys/encoding';
import { fail, ProductKeysError } from '../productkeys/errors';
import { headHash, parseHeadV2, verifyHeadMac } from '../productkeys/head';
import { openMailCandidate, wipeOpenedMailKeys } from '../productkeys/mailCandidate';
import { openAuthority, openRootDescriptor } from '../productkeys/secretBundle';
import type { Availability } from '../productkeys/productBundle';
import { readProductKeys } from '../productkeys/read';
import { verifyCommittedSecrets } from '../productkeys/committedSecrets';
import type { SuccessorInput, SuccessorOutput } from '../productkeys/successor';
import { buildSuccessor } from '../productkeys/successor';
import { acceptHead } from './account-head';
import type { CredentialHeads } from './credential-ops';
import type { VaultState } from './state';
import { vaults } from './state';

interface MailHistory {
	history: HistoryKey[];
	availability: Map<string, Availability>;
	pqKeys: openpgp.PrivateKey[];
}

async function mailHistory(v: VaultState, args: Pick<PrepareProductKeysArgs, 'accountId' | 'historyEvents' | 'scope' | 'availability' | 'pq'>): Promise<MailHistory | null> {
	await verifyHistory(args.accountId, args.historyEvents, { count: args.scope.historyEventCount, root: args.scope.keyHistoryRoot });
	const history = historyKeys(args.historyEvents);
	const availability = new Map<string, Availability>(args.availability.map((a) => [a.keyId, a.state]));
	const pq = args.pq;
	if (!pq || pq.historyEvents.length === 0) return { history, availability, pqKeys: [] };
	await verifyHistory(keyScopeId(args.accountId, 'internal-pq'), pq.historyEvents, { count: pq.historyEventCount, root: pq.keyHistoryRoot });
	if (!v.pq) return null;
	for (const a of pq.availability) availability.set(a.keyId, a.state);
	return { history: [...history, ...historyKeys(pq.historyEvents)], availability, pqKeys: [...v.pq.keys.values()].map((e) => e.privateKey) };
}

function unusable(accountId: string): { ok: false; code: 'locked' | 'unsupported' } | null {
	const v = vaults.get(accountId);
	if (!v) return { ok: false, code: 'locked' };
	if (v.authScheme !== 'opaque_v1' || !v.masterKey) return { ok: false, code: 'unsupported' };
	return null;
}

export async function handlePrepareProductKeys(args: PrepareProductKeysArgs): Promise<PrepareProductKeysResponse> {
	const refused = unusable(args.accountId);
	if (refused) return refused;
	const v = vaults.get(args.accountId)!;
	let adopted: Uint8Array | undefined;
	try {
		await requireNoHeadMark(args.accountId);
		if (args.candidate) {
			const opened = await openMailCandidate(args.accountId, v.masterKey!, v.keyPassword, args.candidate);
			adopted = opened.root.slice();
			wipeOpenedMailKeys(opened);
		}
		const mail = await mailHistory(v, args);
		if (!mail) return { ok: false, code: 'locked' };
		const output = await buildConversion({
			accountId: args.accountId,
			amk: v.masterKey!,
			keyPassword: v.keyPassword,
			scope: args.scope,
			sessionEpoch: args.sessionEpoch,
			previousHeadHash: args.previousHeadHash,
			credentialHashes: args.credentialHashes,
			slotHashes: args.slotHashes,
			history: mail.history,
			availability: mail.availability,
			accountKeys: args.accountKeys,
			aliasKeys: args.aliasKeys,
			pqKeys: mail.pqKeys,
			...(adopted ? { appRoot: adopted } : {})
		});
		return { ok: true, output };
	} catch (err) {
		if (err instanceof ProductKeysError) return { ok: false, code: 'invalid', message: err.message };
		throw err;
	} finally {
		adopted?.fill(0);
	}
}

export async function handlePrepareSuccessorHead(args: PrepareSuccessorHeadArgs): Promise<PrepareSuccessorHeadResponse> {
	const refused = unusable(args.accountId);
	if (refused) return refused;
	const v = vaults.get(args.accountId)!;
	try {
		const mail = await mailHistory(v, args);
		if (!mail) return { ok: false, code: 'locked' };
		const output = await buildSuccessor({
			accountId: args.accountId,
			amk: v.masterKey!,
			keyPassword: v.keyPassword,
			scope: args.scope,
			sessionEpoch: args.sessionEpoch,
			credentialHashes: args.credentialHashes,
			slotHashes: args.slotHashes,
			history: mail.history,
			availability: mail.availability,
			accountKeys: args.accountKeys,
			aliasKeys: args.aliasKeys,
			pqKeys: mail.pqKeys,
			previous: args.previous,
			secretBundles: args.secretBundles,
			products: args.products
		});
		await acceptHead(v, args.previous.raw);
		return { ok: true, output };
	} catch (err) {
		if (err instanceof ProductKeysError) return { ok: false, code: 'invalid', message: err.message };
		throw err;
	}
}

async function transition(v: VaultState, state: SuccessorState, change: Pick<SuccessorInput, 'migration' | 'rotation'>): Promise<SuccessorOutput> {
	const mail = await mailHistory(v, { accountId: v.accountId, ...state });
	if (!mail || !v.masterKey) fail('context', 'the account keys are not open');
	const output = await buildSuccessor({
		...state,
		accountId: v.accountId,
		amk: v.masterKey,
		keyPassword: v.keyPassword,
		history: mail.history,
		availability: mail.availability,
		pqKeys: mail.pqKeys,
		...change
	});
	if (!output) fail('context', 'no account head to publish');
	await acceptHead(v, state.previous.raw);
	return output;
}

export const credentialHeads: CredentialHeads = {
	build: async (v, state, migration) => (await transition(v, state, { migration })).activation,
	rotate: (v, state, rotation) => transition(v, state, { rotation }),
	verify: verifyCommittedSecrets
};

export async function handleReadProductKeys(args: ReadProductKeysArgs): Promise<ReadProductKeysResponse> {
	const refused = unusable(args.accountId);
	if (refused) return refused;
	const v = vaults.get(args.accountId)!;
	try {
		const { mailPublicKeysArmored, ...rest } = args;
		const mailKeys = await Promise.all(mailPublicKeysArmored.map((armoredKey) => openpgp.readKey({ armoredKey })));
		const result = await readProductKeys({
			...rest,
			amk: v.masterKey!,
			keyPassword: v.keyPassword,
			mailKeys
		});
		await acceptHead(v, args.head.raw);
		return { ok: true, result };
	} catch (err) {
		if (err instanceof ProductKeysError) return { ok: false, code: 'invalid', message: err.message };
		throw err;
	}
}

export async function handleSealProductHandoff(args: SealProductHandoffArgs): Promise<SealProductHandoffResponse> {
	const refused = unusable(args.accountId);
	if (refused) return refused;
	const v = vaults.get(args.accountId)!;
	const amk = v.masterKey!;
	try {
		await verifyHeadMac(amk, args.accountId, args.head.raw, args.head.mac);
		const head = parseHeadV2(args.head.raw);
		const grant = parseGrant(args.grant);
		if (grant.accountId !== args.accountId || head.accountId !== args.accountId) fail('context', 'grant names another account');
		if (grant.accountHeadRevision !== head.stateRevision || !bytesEqual(grant.accountHeadHash, await headHash(args.head.raw))) {
			fail('context', 'grant names another head');
		}
		if (grant.authorityEpoch !== head.authorityEpoch) fail('context', 'authority epoch');
		await acceptHead(v, args.head.raw);
		const d = head.productDescriptors.find((x) => x.product === grant.product);
		if (!d) fail('context', 'product is not committed');
		const committed = new Set(head.bundleDescriptorHashes.map((h) => h.join(',')));
		const rootBundle = args.secretBundles.find((b) => b.bundleId === d.rootBundleId && b.revision === d.rootBundleRevision);
		if (!rootBundle || !bytesEqual(await sha256(rootBundle.bundle), d.rootBundleCiphertextHash)) fail('context', 'root descriptor');
		const root = await openRootDescriptor(amk, rootBundle.bundle, {
			accountId: args.accountId,
			amkEpoch: head.amkEpoch,
			bundleId: d.rootBundleId,
			revision: d.rootBundleRevision
		});
		try {
			if (
				root.product !== grant.product ||
				root.productKeyEpoch !== d.productKeyEpoch ||
				grant.productKeyEpoch !== d.productKeyEpoch ||
				root.identityManifestId !== d.identityManifestId ||
				grant.manifestId !== d.identityManifestId ||
				root.identityManifestRevision !== d.identityManifestRevision ||
				grant.manifestRevision !== d.identityManifestRevision ||
				!bytesEqual(root.identityManifestHash, d.identityManifestHash) ||
				!bytesEqual(grant.manifestHash, d.identityManifestHash)
			) {
				fail('context', 'grant does not match the committed product');
			}
			let signer: openpgp.PrivateKey | null = null;
			for (const b of args.secretBundles) {
				if (!committed.has((await sha256(b.bundle)).join(','))) continue;
				try {
					const a = await openAuthority(amk, b.bundle, { accountId: args.accountId, amkEpoch: head.amkEpoch, bundleId: b.bundleId, revision: b.revision });
					if (a.authorityKeyId !== head.authorityKeyId || a.authorityEpoch !== head.authorityEpoch) continue;
					signer = await openpgp.readPrivateKey({ binaryKey: a.secretKey.slice() });
					a.secretKey.fill(0);
					break;
				} catch (err) {
					if ((err as { code?: string }).code !== 'context') throw err;
				}
			}
			if (!signer) fail('context', 'authority bundle is missing');
			return { ok: true, envelope: await sealHandoff(grant, root.productRoot, args.receiverPublicKey, signer) };
		} finally {
			root.productRoot.fill(0);
		}
	} catch (err) {
		if (err instanceof ProductKeysError) return { ok: false, code: 'invalid', message: err.message };
		throw err;
	}
}
