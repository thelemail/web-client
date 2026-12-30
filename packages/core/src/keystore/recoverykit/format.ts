import type { Json } from '../productkeys/canonical';
import { decodeCanonical, encodeCanonical, utf8 } from '../productkeys/canonical';
import { b64encode, bytesEqual, sha256 } from '../productkeys/encoding';
import { NONCE_LEN, open, SALT_LEN, seal, transcript } from '../productkeys/envelope';
import type { Obj } from '../productkeys/fields';
import { array, bin, exact, hash, id, int, optBin, revisionKey, sortedUnique, str, timestamp, tupleKey } from '../productkeys/fields';
import { ProductKeysError } from '../productkeys/errors';
import { as, refuse } from './errors';

export const KIT_VERSION = 2;
export const MAX_PACKAGE_BYTES = 64 << 20;
export const ENTROPY_LEN = 32;
export const AMK_LEN = 32;

const PROFILE_ID = 'offline-amk-wrap-v2';
const WRAP_INFO = 'thelemail/offline-recovery/v2';
const MANIFEST_INFO = 'thelemail/offline-recovery-manifest/v2';
const SNAPSHOT_DOMAIN = 'thelemail/recovery-snapshot/v2';
const MAX_ORIGIN_BYTES = 256;
const TAG_LEN = 16;

const PACKAGE_FIELDS = ['amkWrapper', 'bundles', 'headEnvelope', 'manifest', 'manifestMac', 'publicHistory', 'publicationEvidence', 'version'];
const WRAPPER_FIELDS = ['ciphertext', 'header'];
const HEADER_FIELDS = ['accountId', 'amkEpoch', 'createdAt', 'kitId', 'nonce', 'origin', 'profileId', 'salt', 'version'];
const MANIFEST_FIELDS = ['accountId', 'amkEpoch', 'amkWrapperHash', 'bundles', 'capturedAt', 'headHash', 'historyRoot', 'kitId', 'snapshotRevision', 'version'];
const REF_FIELDS = ['bundleId', 'ciphertextHash', 'revision'];
const ENVELOPE_FIELDS = ['authorityPublicKey', 'authoritySignature', 'head', 'legacySignature', 'mac', 'previousHeadHash', 'products', 'transitionSignature'];
const PRODUCT_FIELDS = ['dataManifest', 'delegation', 'identityManifest', 'product'];
const SIGNED_FIELDS = ['record', 'signature'];
const DELEGATION_FIELDS = ['record', 'signature', 'signingPublicKey'];
const HISTORY_FIELDS = ['external', 'internalPq'];
const EVIDENCE_FIELDS = ['inclusionProof', 'record', 'signature'];
const BUNDLE_FIELDS = ['bundle', 'bundleId', 'revision'];
const SOURCE_FIELDS = ['bundles', 'headEnvelope', 'publicHistory', 'publicationEvidence'];

const NULLABLE = new Set(['authoritySignature', 'legacySignature', 'previousHeadHash', 'publicationEvidence', 'transitionSignature']);

export interface KitHeader {
	kitId: string;
	accountId: string;
	origin: string;
	createdAt: string;
	amkEpoch: number;
	salt: Uint8Array;
	nonce: Uint8Array;
}

export interface KitBundleRef {
	bundleId: string;
	revision: number;
	ciphertextHash: Uint8Array;
}

export interface KitManifest {
	kitId: string;
	accountId: string;
	amkEpoch: number;
	snapshotRevision: number;
	capturedAt: string;
	headHash: Uint8Array;
	historyRoot: Uint8Array;
	amkWrapperHash: Uint8Array;
	bundles: KitBundleRef[];
}

export interface KitSigned {
	record: Uint8Array;
	signature: Uint8Array;
}

export interface KitProduct {
	product: string;
	identityManifest: KitSigned;
	dataManifest: KitSigned[];
	delegation: KitSigned & { signingPublicKey: Uint8Array };
}

export interface KitEvidence extends KitSigned {
	inclusionProof: string;
}

export interface KitBundle {
	bundleId: string;
	revision: number;
	bundle: Uint8Array;
}

export interface KitSources {
	headEnvelope: {
		head: Uint8Array;
		mac: Uint8Array;
		previousHeadHash: Uint8Array | null;
		authoritySignature: Uint8Array | null;
		legacySignature: Uint8Array | null;
		transitionSignature: Uint8Array | null;
		authorityPublicKey: Uint8Array;
		products: KitProduct[];
	};
	publicHistory: { external: Uint8Array[]; internalPq: Uint8Array[] };
	publicationEvidence: KitEvidence | null;
	bundles: KitBundle[];
}

export interface KitPackage extends KitSources {
	amkWrapper: Uint8Array;
	manifest: Uint8Array;
	manifestMac: Uint8Array;
}

const shape = (v: Json, names: readonly string[]) => exact(v, names, NULLABLE);
const signed = (o: Obj): KitSigned => ({ record: bin(o, 'record'), signature: bin(o, 'signature') });
const binaries = (o: Obj, key: string) => array(o, key).map((v) => bin({ [key]: v }, key));

function parseSources(o: Obj): KitSources {
	const e = shape(o.headEnvelope, ENVELOPE_FIELDS);
	const history = shape(o.publicHistory, HISTORY_FIELDS);
	const evidence = o.publicationEvidence === null ? null : shape(o.publicationEvidence, EVIDENCE_FIELDS);
	return {
		headEnvelope: {
			head: bin(e, 'head'),
			mac: bin(e, 'mac'),
			previousHeadHash: optBin(e, 'previousHeadHash'),
			authoritySignature: optBin(e, 'authoritySignature'),
			legacySignature: optBin(e, 'legacySignature'),
			transitionSignature: optBin(e, 'transitionSignature'),
			authorityPublicKey: bin(e, 'authorityPublicKey'),
			products: array(e, 'products').map((item) => {
				const p = shape(item, PRODUCT_FIELDS);
				const delegation = shape(p.delegation, DELEGATION_FIELDS);
				return {
					product: str(p, 'product'),
					identityManifest: signed(shape(p.identityManifest, SIGNED_FIELDS)),
					dataManifest: array(p, 'dataManifest').map((page) => signed(shape(page, SIGNED_FIELDS))),
					delegation: { ...signed(delegation), signingPublicKey: bin(delegation, 'signingPublicKey') }
				};
			})
		},
		publicHistory: { external: binaries(history, 'external'), internalPq: binaries(history, 'internalPq') },
		publicationEvidence: evidence && { ...signed(evidence), inclusionProof: str(evidence, 'inclusionProof') },
		bundles: array(o, 'bundles').map((item) => {
			const b = shape(item, BUNDLE_FIELDS);
			return { bundleId: str(b, 'bundleId'), revision: int(b, 'revision'), bundle: bin(b, 'bundle') };
		})
	};
}

export function readSources(value: unknown): KitSources {
	return as('malformed', () => parseSources(shape(value as Json, SOURCE_FIELDS)));
}

export function parsePackage(raw: Uint8Array): KitPackage {
	if (raw.length > MAX_PACKAGE_BYTES) refuse('too-large');
	return as('malformed', () => {
		const o = shape(decodeCanonical(raw, MAX_PACKAGE_BYTES), PACKAGE_FIELDS);
		if (int(o, 'version') !== KIT_VERSION) refuse('malformed', 'version');
		return { ...parseSources(o), amkWrapper: bin(o, 'amkWrapper'), manifest: bin(o, 'manifest'), manifestMac: bin(o, 'manifestMac') };
	});
}

const b64OrNull = (b: Uint8Array | null) => b && b64encode(b);
const signedJson = (s: KitSigned) => ({ record: b64encode(s.record), signature: b64encode(s.signature) });

export function encodePackage(p: KitPackage): Uint8Array {
	const e = p.headEnvelope;
	const raw = encodeCanonical({
		version: KIT_VERSION,
		amkWrapper: b64encode(p.amkWrapper),
		manifest: b64encode(p.manifest),
		manifestMac: b64encode(p.manifestMac),
		headEnvelope: {
			head: b64encode(e.head),
			mac: b64encode(e.mac),
			previousHeadHash: b64OrNull(e.previousHeadHash),
			authoritySignature: b64OrNull(e.authoritySignature),
			legacySignature: b64OrNull(e.legacySignature),
			transitionSignature: b64OrNull(e.transitionSignature),
			authorityPublicKey: b64encode(e.authorityPublicKey),
			products: e.products.map((product) => ({
				product: product.product,
				identityManifest: signedJson(product.identityManifest),
				dataManifest: product.dataManifest.map(signedJson),
				delegation: { ...signedJson(product.delegation), signingPublicKey: b64encode(product.delegation.signingPublicKey) }
			}))
		},
		publicHistory: { external: p.publicHistory.external.map(b64encode), internalPq: p.publicHistory.internalPq.map(b64encode) },
		publicationEvidence: p.publicationEvidence && { ...signedJson(p.publicationEvidence), inclusionProof: p.publicationEvidence.inclusionProof },
		bundles: p.bundles.map((b) => ({ bundleId: b.bundleId, revision: b.revision, bundle: b64encode(b.bundle) }))
	});
	if (raw.length > MAX_PACKAGE_BYTES) refuse('too-large');
	return raw;
}

const headerJson = (h: KitHeader): Obj => ({
	version: KIT_VERSION,
	kitId: h.kitId,
	accountId: h.accountId,
	origin: h.origin,
	createdAt: h.createdAt,
	amkEpoch: h.amkEpoch,
	profileId: PROFILE_ID,
	salt: b64encode(h.salt),
	nonce: b64encode(h.nonce)
});

function openWrapper(raw: Uint8Array): { header: KitHeader; aad: Uint8Array; ciphertext: Uint8Array } {
	return as('malformed', () => {
		const w = shape(decodeCanonical(raw, MAX_PACKAGE_BYTES), WRAPPER_FIELDS);
		const h = shape(w.header, HEADER_FIELDS);
		if (int(h, 'version') !== KIT_VERSION || str(h, 'profileId') !== PROFILE_ID) refuse('malformed', 'header version or profile');
		const origin = str(h, 'origin');
		if (origin === '' || utf8(origin).length > MAX_ORIGIN_BYTES) refuse('malformed', 'origin');
		const header: KitHeader = {
			kitId: id(h, 'kitId'),
			accountId: id(h, 'accountId'),
			origin,
			createdAt: timestamp(h, 'createdAt'),
			amkEpoch: int(h, 'amkEpoch'),
			salt: bin(h, 'salt', SALT_LEN),
			nonce: bin(h, 'nonce', NONCE_LEN)
		};
		return { header, aad: encodeCanonical(h), ciphertext: bin(w, 'ciphertext', AMK_LEN + TAG_LEN) };
	});
}

export function parseWrapper(raw: Uint8Array): KitHeader {
	return openWrapper(raw).header;
}

export async function wrapAmk(entropy: Uint8Array, amk: Uint8Array, h: KitHeader): Promise<Uint8Array> {
	if (entropy.length !== ENTROPY_LEN || amk.length !== AMK_LEN) refuse('malformed', 'key length');
	const header = headerJson(h);
	const ciphertext = await seal(entropy, WRAP_INFO, encodeCanonical(header), h.salt, h.nonce, amk);
	const raw = encodeCanonical({ header, ciphertext: b64encode(ciphertext) });
	parseWrapper(raw);
	return raw;
}

export async function unwrapAmk(entropy: Uint8Array, raw: Uint8Array): Promise<Uint8Array> {
	const { header, aad, ciphertext } = openWrapper(raw);
	try {
		return await open(entropy, WRAP_INFO, aad, header.salt, header.nonce, ciphertext);
	} catch (err) {
		if (err instanceof ProductKeysError && err.code === 'decrypt') refuse('decrypt');
		throw err;
	}
}

export function encodeManifest(m: KitManifest): Uint8Array {
	const raw = encodeCanonical({
		version: KIT_VERSION,
		kitId: m.kitId,
		accountId: m.accountId,
		amkEpoch: m.amkEpoch,
		snapshotRevision: m.snapshotRevision,
		capturedAt: m.capturedAt,
		headHash: b64encode(m.headHash),
		historyRoot: b64encode(m.historyRoot),
		amkWrapperHash: b64encode(m.amkWrapperHash),
		bundles: m.bundles.map((b) => ({ bundleId: b.bundleId, revision: b.revision, ciphertextHash: b64encode(b.ciphertextHash) }))
	});
	parseManifest(raw);
	return raw;
}

export const bundleKey = (b: { bundleId: string; revision: number }) => tupleKey(b.bundleId, revisionKey(b.revision));

export function parseManifest(raw: Uint8Array): KitManifest {
	return as('malformed', () => {
		const o = shape(decodeCanonical(raw, MAX_PACKAGE_BYTES), MANIFEST_FIELDS);
		if (int(o, 'version') !== KIT_VERSION) refuse('malformed', 'manifest version');
		const bundles = array(o, 'bundles').map((item) => {
			const b = shape(item, REF_FIELDS);
			return { bundleId: id(b, 'bundleId'), revision: int(b, 'revision', 1), ciphertextHash: hash(b, 'ciphertextHash') };
		});
		if (bundles.length === 0) refuse('malformed', 'manifest bundles');
		sortedUnique(bundles, bundleKey);
		return {
			kitId: id(o, 'kitId'),
			accountId: id(o, 'accountId'),
			amkEpoch: int(o, 'amkEpoch'),
			snapshotRevision: int(o, 'snapshotRevision', 1),
			capturedAt: timestamp(o, 'capturedAt'),
			headHash: hash(o, 'headHash'),
			historyRoot: hash(o, 'historyRoot'),
			amkWrapperHash: hash(o, 'amkWrapperHash'),
			bundles
		};
	});
}

export async function manifestMac(amk: Uint8Array, accountId: string, raw: Uint8Array): Promise<Uint8Array> {
	const base = await crypto.subtle.importKey('raw', amk as BufferSource, 'HKDF', false, ['deriveKey']);
	const key = await crypto.subtle.deriveKey(
		{ name: 'HKDF', hash: 'SHA-256', salt: (await sha256(utf8(accountId))) as BufferSource, info: utf8(MANIFEST_INFO) as BufferSource },
		base,
		{ name: 'HMAC', hash: 'SHA-256', length: 256 },
		false,
		['sign']
	);
	return new Uint8Array(await crypto.subtle.sign('HMAC', key, transcript(SNAPSHOT_DOMAIN, raw) as BufferSource));
}

export async function authenticate(p: KitPackage, amk: Uint8Array): Promise<{ header: KitHeader; manifest: KitManifest }> {
	const header = parseWrapper(p.amkWrapper);
	if (!bytesEqual(await manifestMac(amk, header.accountId, p.manifest), p.manifestMac)) refuse('signature');
	const manifest = parseManifest(p.manifest);
	if (
		manifest.kitId !== header.kitId ||
		manifest.accountId !== header.accountId ||
		manifest.amkEpoch !== header.amkEpoch ||
		!bytesEqual(manifest.amkWrapperHash, await sha256(p.amkWrapper))
	) {
		refuse('context', 'manifest does not describe the wrapped key');
	}
	return { header, manifest };
}
