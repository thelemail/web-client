import * as openpgp from 'openpgp';
import { entropyToMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { arrayBufferBytes } from '../../keys/bytes';
import { lockKey } from '../../keys/pgpKeys';
import { derivePgpPassphrase } from '../opaque-params';
import { historyKeys, verifyHistory } from '../productkeys/convert';
import { b64encode, bytesEqual, keyScopeId, randomUuid, sha256 } from '../productkeys/encoding';
import { NONCE_LEN, randomBytes, SALT_LEN } from '../productkeys/envelope';
import { formatTime } from '../productkeys/fields';
import { headHash, parseHeadV2, type HeadV2 } from '../productkeys/head';
import { parseIdentityManifest, USAGE } from '../productkeys/manifests';
import { ENTRY, isProduct, type Entry } from '../productkeys/productBundle';
import type { ProductReadInput } from '../productkeys/read';
import { readProductSecrets } from '../productkeys/read';
import { asAsync, as, refuse } from './errors';
import type { KitEvidence, KitHeader, KitManifest, KitPackage, KitSources } from './format';
import { authenticate, bundleKey, encodeManifest, encodePackage, ENTROPY_LEN, manifestMac, parsePackage, parseWrapper, unwrapAmk, wrapAmk } from './format';
import { decodePhrase, phraseWords } from './phrase';

export const MIN_PASSPHRASE_LEN = 12;

const EXPORTED: Record<string, string> = {
	[ENTRY.mailIdentity]: 'mail',
	[ENTRY.mailAlias]: 'alias',
	[ENTRY.calendarIdentity]: 'calendar'
};

export interface KitContents {
	header: KitHeader;
	manifest: KitManifest;
	head: HeadV2;
	sha256: Uint8Array;
	evidence: KitEvidence | null;
	keys: Entry[];
}

export interface LockedKey {
	name: string;
	keyId: string;
	purpose: string;
	keyEpoch: number;
	fingerprint: string;
	armored: string;
}

export function clearKit(contents: KitContents): void {
	for (const k of contents.keys) k.material?.fill(0);
}

export function newPhrase(): string {
	const entropy = randomBytes(ENTROPY_LEN);
	try {
		return entropyToMnemonic(entropy, wordlist);
	} finally {
		entropy.fill(0);
	}
}

export async function newWrapper(amk: Uint8Array, phrase: string, kit: Pick<KitHeader, 'accountId' | 'origin' | 'amkEpoch'>, now = new Date()): Promise<{ kitId: string; raw: Uint8Array }> {
	const entropy = decodePhrase(phrase);
	try {
		const kitId = randomUuid();
		return { kitId, raw: await wrapAmk(entropy, amk, { ...kit, kitId, createdAt: formatTime(now), salt: randomBytes(SALT_LEN), nonce: randomBytes(NONCE_LEN) }) };
	} finally {
		entropy.fill(0);
	}
}

export async function assembleKit(amk: Uint8Array, wrapper: Uint8Array, sources: KitSources, now = new Date()): Promise<{ pkg: Uint8Array; contents: KitContents }> {
	const header = parseWrapper(wrapper);
	const head = as('contents', () => parseHeadV2(sources.headEnvelope.head));
	if (head.accountId !== header.accountId) refuse('context', 'wrapper belongs to another account');
	if (head.amkEpoch !== header.amkEpoch) refuse('epoch');
	const pkg = await assemble(amk, wrapper, 1, sources, now);
	return { pkg, contents: await checkKit(pkg, amk) };
}

export async function createKit(amk: Uint8Array, origin: string, sources: KitSources, words?: string, now = new Date()): Promise<{ pkg: Uint8Array; phrase: string; contents: KitContents }> {
	const { accountId, amkEpoch } = as('contents', () => parseHeadV2(sources.headEnvelope.head));
	const phrase = words ? phraseWords(words).join(' ') : newPhrase();
	const wrapper = await newWrapper(amk, phrase, { accountId, origin, amkEpoch }, now);
	return { phrase, ...(await assembleKit(amk, wrapper.raw, sources, now)) };
}

export async function refreshKit(amk: Uint8Array, previousRaw: Uint8Array, sources: KitSources, now = new Date()): Promise<{ pkg: Uint8Array; contents: KitContents }> {
	const previous = parsePackage(previousRaw);
	const { header, manifest } = await authenticate(previous, amk);
	const head = as('contents', () => parseHeadV2(sources.headEnvelope.head));
	if (head.accountId !== header.accountId) refuse('context', 'package belongs to another account');
	if (head.amkEpoch !== header.amkEpoch) refuse('epoch');
	const pkg = await assemble(amk, previous.amkWrapper, manifest.snapshotRevision + 1, sources, now);
	return { pkg, contents: await checkKit(pkg, amk) };
}

export async function openKit(raw: Uint8Array, phrase: string): Promise<KitContents> {
	const entropy = decodePhrase(phrase);
	try {
		const p = parsePackage(raw);
		const amk = await unwrapAmk(entropy, p.amkWrapper);
		try {
			return await read(p, raw, amk);
		} finally {
			amk.fill(0);
		}
	} finally {
		entropy.fill(0);
	}
}

export async function checkKit(raw: Uint8Array, amk: Uint8Array): Promise<KitContents> {
	return read(parsePackage(raw), raw, amk);
}

export async function lockKeys(contents: KitContents, passphrase: string): Promise<LockedKey[]> {
	if ([...passphrase].length < MIN_PASSPHRASE_LEN) refuse('passphrase');
	const out: LockedKey[] = [];
	for (const k of contents.keys) {
		if (!k.material) continue;
		const key = await openpgp.readPrivateKey({ binaryKey: arrayBufferBytes(k.material) });
		const fingerprint = key.getFingerprint().toLowerCase();
		out.push({
			name: `${EXPORTED[k.purpose]}-${k.keyEpoch}-${fingerprint.slice(0, 16)}.asc`,
			keyId: k.keyId,
			purpose: k.purpose,
			keyEpoch: k.keyEpoch,
			fingerprint,
			armored: (await lockKey(key, passphrase)).armor()
		});
	}
	return out;
}

async function assemble(amk: Uint8Array, amkWrapper: Uint8Array, snapshotRevision: number, src: KitSources, now: Date): Promise<Uint8Array> {
	const header = parseWrapper(amkWrapper);
	const head = as('contents', () => parseHeadV2(src.headEnvelope.head));
	const bundles = src.bundles.toSorted((a, b) => (bundleKey(a) < bundleKey(b) ? -1 : 1));
	const manifest = encodeManifest({
		kitId: header.kitId,
		accountId: header.accountId,
		amkEpoch: header.amkEpoch,
		snapshotRevision,
		capturedAt: formatTime(now),
		headHash: await headHash(src.headEnvelope.head),
		historyRoot: head.keyHistoryRoot,
		amkWrapperHash: await sha256(amkWrapper),
		bundles: await Promise.all(bundles.map(async (b) => ({ bundleId: b.bundleId, revision: b.revision, ciphertextHash: await sha256(b.bundle) })))
	});
	return encodePackage({ ...src, bundles, amkWrapper, manifest, manifestMac: await manifestMac(amk, header.accountId, manifest) });
}

async function read(p: KitPackage, raw: Uint8Array, amk: Uint8Array): Promise<KitContents> {
	const { header, manifest } = await authenticate(p, amk);
	const head = await matchHead(p, manifest);
	const introduced = await readHistory(head, p);
	const secrets = await asAsync('contents', async () => {
		const { secrets } = await readProductSecrets({
			accountId: head.accountId,
			amk,
			keyPassword: await derivePgpPassphrase(amk),
			mailKeys: introduced.keys,
			authorityKey: p.headEnvelope.authorityPublicKey,
			head: {
				raw: p.headEnvelope.head,
				mac: p.headEnvelope.mac,
				previousHeadHash: p.headEnvelope.previousHeadHash,
				authority: p.headEnvelope.authoritySignature,
				legacy: p.headEnvelope.legacySignature,
				transition: p.headEnvelope.transitionSignature
			},
			secretBundles: p.bundles,
			products: readInput(p, head)
		});
		return secrets;
	});
	const contents: KitContents = {
		header,
		manifest,
		head,
		sha256: await sha256(raw),
		evidence: p.publicationEvidence,
		keys: secrets.flatMap((s) => s.entries).filter((e) => e.purpose in EXPORTED)
	};
	for (const e of secrets.flatMap((s) => s.entries)) if (!(e.purpose in EXPORTED)) e.material?.fill(0);
	try {
		await checkReferences(p, head);
		checkIdentities(p, introduced);
		return contents;
	} catch (err) {
		clearKit(contents);
		throw err;
	}
}

async function matchHead(p: KitPackage, m: KitManifest): Promise<HeadV2> {
	if (!bytesEqual(await headHash(p.headEnvelope.head), m.headHash)) refuse('context', 'head hash');
	const head = as('contents', () => parseHeadV2(p.headEnvelope.head));
	if (head.accountId !== m.accountId || head.amkEpoch !== m.amkEpoch || !bytesEqual(head.keyHistoryRoot, m.historyRoot)) {
		refuse('context', 'head does not match the manifest');
	}
	if (p.bundles.length !== m.bundles.length) refuse('context', 'package does not hold exactly the listed bundles');
	for (const [i, ref] of m.bundles.entries()) {
		const b = p.bundles[i];
		if (b.bundleId !== ref.bundleId || b.revision !== ref.revision || !bytesEqual(await sha256(b.bundle), ref.ciphertextHash)) {
			refuse('context', `bundle ${ref.bundleId}/${ref.revision}`);
		}
	}
	return head;
}

interface Introduced {
	keys: openpgp.Key[];
	external: Set<string>;
	pq: Set<string>;
}

async function readHistory(head: HeadV2, p: KitPackage): Promise<Introduced> {
	const { external, internalPq } = p.publicHistory;
	return asAsync('history', async () => {
		await verifyHistory(head.accountId, external, { count: head.historyEventCount, root: head.keyHistoryRoot });
		await verifyHistory(keyScopeId(head.accountId, 'internal-pq'), internalPq);
		const events = historyKeys(external);
		const keys = await Promise.all(events.map((k) => openpgp.readKey({ binaryKey: arrayBufferBytes(k.publicKeyBytes) }).catch(() => null)));
		return {
			keys: keys.filter((k) => k !== null),
			external: new Set(events.map((k) => k.keyId)),
			pq: new Set(historyKeys(internalPq).map((k) => k.keyId))
		};
	});
}

function readInput(p: KitPackage, head: HeadV2): ProductReadInput[] {
	const { products } = p.headEnvelope;
	if (products.length !== head.productDescriptors.length) refuse('context', 'products');
	return products.map((item, i) => {
		const { product, ...records } = item;
		if (!isProduct(product) || product !== head.productDescriptors[i].product) refuse('context', 'products');
		return { product, ...records, bundles: p.bundles };
	});
}

async function checkReferences(p: KitPackage, head: HeadV2): Promise<void> {
	const named = new Set(head.bundleDescriptorHashes.map(b64encode));
	for (const product of p.headEnvelope.products) {
		const manifest = as('contents', () => parseIdentityManifest(product.identityManifest.record));
		for (const ref of manifest.bundles) named.add(b64encode(ref.ciphertextHash));
	}
	for (const b of p.bundles) {
		if (!named.has(b64encode(await sha256(b.bundle)))) refuse('context', `bundle ${b.bundleId}/${b.revision} is not part of this head`);
	}
	if (named.size !== p.bundles.length) refuse('context', 'bundles are missing');
}

function checkIdentities(p: KitPackage, introduced: Introduced): void {
	const listed = new Set<string>();
	for (const product of p.headEnvelope.products) {
		if (product.product !== 'app') continue;
		for (const k of parseIdentityManifest(product.identityManifest.record).identityKeys) {
			if (k.usage !== USAGE.mailIdentity) continue;
			listed.add(k.keyId);
			if (!introduced.external.has(k.keyId) && !introduced.pq.has(k.keyId)) refuse('history', `key ${k.keyId} was never introduced`);
		}
	}
	for (const keyId of introduced.pq) if (!listed.has(keyId)) refuse('history', `key ${keyId} is not in the identity manifest`);
}
