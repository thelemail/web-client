import * as openpgp from 'openpgp';
import { canDecrypt, LIMITS, lookupProfile, requireCreate } from '../registry';
import { ALGO_MLDSA65_ED25519, ALGO_MLKEM768_X25519 } from '../../keys/mailShapes';
import { PgpProfileError, conforms, scanOuter, violation, type Outer, type ScanPolicy, type Suite } from './packets';
import type { ProfileId } from '../../interop/generated/profile-ids';
import { arrayBufferBytes } from '../../keys/bytes';

export { PgpProfileError } from './packets';
export type { Reason } from './packets';

export type Scope = 'storage' | 'shared' | 'external';
export type Entry = 'read' | 'strict';

export const MAIL_CLASSIC = 'mail-classic-v1';
export const MAIL_PQ = 'mail-pq-v1';
export const REASON_RECIPIENT_NOT_PQ = 'recipient_not_pq';
export const PROFILE_EXTERNAL = 'external';
const LEGACY_V4 = 'legacy-import-openpgp-curve25519-v4';
const LEGACY_CURVE25519 = 'legacy-import-openpgp-curve25519-legacy';
const LEGACY_SEIPD_V2 = 'legacy-import-openpgp-seipd-v2';

const MAX_SIGNATURES = 8;
const RATIO_FLOOR = 64 << 10;
const FEATURE_SEIPDV2 = 0x08;
const ALGO_ECDH = 18;

const CIPHERS: Record<string, { id: openpgp.enums.symmetric; name: openpgp.enums.symmetricNames; keyBytes: number }> = {
	'aes-128': { id: openpgp.enums.symmetric.aes128, name: 'aes128', keyBytes: 16 },
	'aes-192': { id: openpgp.enums.symmetric.aes192, name: 'aes192', keyBytes: 24 },
	'aes-256': { id: openpgp.enums.symmetric.aes256, name: 'aes256', keyBytes: 32 }
};
const MODES: Record<string, { id: openpgp.enums.aead; name: openpgp.enums.aeadNames }> = {
	eax: { id: openpgp.enums.aead.eax, name: 'eax' },
	ocb: { id: openpgp.enums.aead.ocb, name: 'ocb' },
	gcm: { id: openpgp.enums.aead.gcm, name: 'gcm' }
};
const HASHES: Record<string, openpgp.enums.hash> = {
	'sha-256': openpgp.enums.hash.sha256,
	'sha-384': openpgp.enums.hash.sha384,
	'sha-512': openpgp.enums.hash.sha512
};

interface WriteSuite extends Suite {
	hash: openpgp.enums.hash;
	cipherName: openpgp.enums.symmetricNames;
	aeadName: openpgp.enums.aeadNames;
	keyBytes: number;
	maxRecipients: number;
}

function param(id: string, name: string): string {
	const p = lookupProfile(id);
	const v = p?.parameters.find((x) => x.name === name)?.value;
	if (v === undefined || v === '') {
		throw new PgpProfileError('profile_violation', `${id} has no ${name}`, { field: 'profile' });
	}
	return v;
}

export function suiteFor(id: string): WriteSuite {
	const p = lookupProfile(id);
	if (!p || p.status !== 'admitted' || !p.permissions.create) {
		throw new PgpProfileError('profile_violation', `${id} is not an admitted OpenPGP write profile`, { field: 'profile' });
	}
	if (param(id, 'keyVersion') !== '6' || param(id, 'seipdVersion') !== '2' || param(id, 'compression') !== 'none') {
		throw new PgpProfileError('profile_violation', `${id} parameters`, { field: 'parameters' });
	}
	const cipher = CIPHERS[param(id, 'cipher')];
	const aead = MODES[param(id, 'aeadMode')];
	const hash = HASHES[param(id, 'hash')];
	const chunk = Number(param(id, 'aeadChunkBytes'));
	const encryptAlgorithm = Number(param(id, 'encryptionAlgorithm'));
	if (cipher === undefined || aead === undefined || hash === undefined || !Number.isInteger(encryptAlgorithm)) {
		throw new PgpProfileError('profile_violation', `${id} primitives`, { field: 'parameters' });
	}
	if (!Number.isInteger(chunk) || chunk < 64 || (chunk & (chunk - 1)) !== 0) {
		throw new PgpProfileError('profile_violation', `${id} chunk size ${chunk}`, { field: 'aeadChunkBytes' });
	}
	return {
		profile: id,
		cipher: cipher.id,
		aead: aead.id,
		chunkSizeByte: Math.log2(chunk) - 6,
		encryptAlgorithm,
		exclusive: p.postQuantum,
		hash,
		cipherName: cipher.name,
		aeadName: aead.name,
		keyBytes: cipher.keyBytes,
		maxRecipients: p.limits.maxRecipients
	};
}

function writeConfig(s: WriteSuite): openpgp.PartialConfig {
	return {
		aeadProtect: true,
		preferredSymmetricAlgorithm: s.cipher,
		preferredAEADAlgorithm: s.aead,
		aeadChunkSizeByte: s.chunkSizeByte,
		preferredCompressionAlgorithm: openpgp.enums.compression.uncompressed,
		preferredHashAlgorithm: s.hash
	};
}

export function readConfig(): openpgp.Config {
	return {
		...openpgp.config,
		...writeConfig(suiteFor(MAIL_CLASSIC)),
		maxDecompressedMessageSize: LIMITS.maxImportDecompressedBytes,
		enforceGrammar: true,
		ignoreUnsupportedPackets: false
	};
}

function scopeLimit(scope: Scope, s: WriteSuite): number {
	return scope === 'storage' ? LIMITS.maxOwnerStorageRecipients : s.maxRecipients;
}

function hex(bytes: Uint8Array): string {
	return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface SelfSigned {
	getPrimarySelfSignature(date?: Date, userID?: openpgp.UserID, config?: openpgp.Config): Promise<openpgp.SignaturePacket>;
}

async function advertisesSEIPDv2(key: openpgp.PublicKey): Promise<boolean> {
	try {
		const sig = await (key as unknown as SelfSigned).getPrimarySelfSignature();
		return ((sig.features?.[0] ?? 0) & FEATURE_SEIPDV2) !== 0;
	} catch {
		return false;
	}
}

export interface RecipientProfile {
	profile: typeof MAIL_CLASSIC | typeof MAIL_PQ;
	reason?: typeof REASON_RECIPIENT_NOT_PQ;
}

async function isPostQuantum(key: openpgp.PublicKey): Promise<boolean> {
	if (key.keyPacket.algorithm !== ALGO_MLDSA65_ED25519) return false;
	try {
		return (await key.getEncryptionKey()).keyPacket.algorithm === ALGO_MLKEM768_X25519;
	} catch {
		return false;
	}
}

export async function profileForRecipients(recipients: openpgp.PublicKey[]): Promise<RecipientProfile> {
	if (recipients.length === 0) return { profile: MAIL_CLASSIC };
	const pq = (await Promise.all(recipients.map(isPostQuantum))).filter(Boolean).length;
	if (pq === recipients.length) return { profile: MAIL_PQ };
	if (pq === 0) return { profile: MAIL_CLASSIC };
	return { profile: MAIL_CLASSIC, reason: REASON_RECIPIENT_NOT_PQ };
}

export interface SealArgs {
	profileId?: string;
	scope: Scope;
	plaintext?: Uint8Array;
	recipients: openpgp.PublicKey[];
	signingKeys?: openpgp.PrivateKey[];
	text?: string;
}

function isComposite(algorithm: number | null | undefined): boolean {
	return algorithm === ALGO_MLDSA65_ED25519;
}

export function dualSignerSet(algorithms: (number | null | undefined)[]): boolean {
	if (algorithms.length <= 1) return true;
	return algorithms.length === 2 && isComposite(algorithms[0]) !== isComposite(algorithms[1]);
}

function orderedSigners(keys: openpgp.PrivateKey[] | undefined): openpgp.PrivateKey[] | undefined {
	if (!keys || keys.length === 0) return undefined;
	if (!dualSignerSet(keys.map((k) => k.keyPacket.algorithm as number))) {
		throw new PgpProfileError('profile_violation', 'signers must be one key or one classical and one composite key', { field: 'signers' });
	}
	return [...keys].sort((a, b) => Number(isComposite(a.keyPacket.algorithm as number)) - Number(isComposite(b.keyPacket.algorithm as number)));
}

export async function seal(args: SealArgs & { format: 'armored' }): Promise<string>;
export async function seal(args: SealArgs & { format?: 'binary' }): Promise<Uint8Array>;
export async function seal(args: SealArgs & { format?: 'binary' | 'armored' }): Promise<Uint8Array | string> {
	if (args.recipients.length === 0) throw new PgpProfileError('malformed', 'no recipients');
	const s = suiteFor(args.profileId ?? (await profileForRecipients(args.recipients)).profile);
	requireCreate(s.profile as ProfileId);
	const seen = new Map<string, openpgp.PublicKey>();
	for (const [index, key] of args.recipients.entries()) {
		const sub = await key.getEncryptionKey();
		const fp = sub.getFingerprint().toLowerCase();
		if (s.exclusive && sub.keyPacket.algorithm !== s.encryptAlgorithm) {
			throw new PgpProfileError('profile_violation', `recipient ${key.getFingerprint()} has no ${s.profile} encryption key`, { field: 'recipient', index });
		}
		if (args.scope === 'external' && !(await advertisesSEIPDv2(key))) {
			throw new PgpProfileError('external_profile_required', `recipient ${key.getFingerprint()} needs the external profile`, { index });
		}
		if (!seen.has(fp)) seen.set(fp, key);
	}
	const limit = scopeLimit(args.scope, s);
	if (seen.size > limit) {
		throw new PgpProfileError('too_many_recipients', `${seen.size} recipients for ${args.scope}`);
	}
	const sessionKey: openpgp.SessionKey = {
		data: crypto.getRandomValues(new Uint8Array(s.keyBytes)),
		algorithm: s.cipherName,
		aeadAlgorithm: s.aeadName
	};
	const message: openpgp.Message<openpgp.MaybeStream<Uint8Array<ArrayBuffer> | string>> =
		args.text !== undefined
			? await openpgp.createMessage({ text: args.text })
			: await openpgp.createMessage({ binary: arrayBufferBytes(args.plaintext ?? new Uint8Array()) });
	const bytes = (await openpgp.encrypt({
		message,
		encryptionKeys: [...seen.values()],
		signingKeys: orderedSigners(args.signingKeys),
		sessionKey,
		format: 'binary',
		config: writeConfig(s)
	})) as Uint8Array;
	sessionKey.data.fill(0);
	inspectSealed(bytes, s, [...seen.keys()]);
	if (args.format === 'armored') {
		return openpgp.armor(openpgp.enums.armor.message, bytes, undefined, undefined, undefined, true, { ...openpgp.config });
	}
	return bytes;
}

export function inspectSealed(bytes: Uint8Array, s: Suite, fingerprints: string[]): void {
	const outer = scanOuter(bytes, { strict: s, scope: 'shared', maxPkesk: fingerprints.length, allowNoise: false });
	const want = new Set(fingerprints);
	for (const k of outer.pkesks) {
		const fp = hex(k.fingerprint);
		if (!want.delete(fp)) {
			throw new PgpProfileError('profile_violation', `unexpected recipient ${fp}`, { field: 'pkesk' });
		}
	}
	if (want.size !== 0) {
		throw new PgpProfileError('profile_violation', `${want.size} recipients missing`, { field: 'pkesk' });
	}
}

interface ReadPolicy extends ScanPolicy {
	maxOutput: number;
	maxRatio: number;
	maxSigs: number;
}

function strictPolicy(s: WriteSuite, scope: Scope): ReadPolicy {
	return { strict: s, scope, maxPkesk: scopeLimit(scope, s), allowNoise: false, maxOutput: 0, maxRatio: 0, maxSigs: 2 };
}

function importPolicy(scope: Scope): ReadPolicy {
	return {
		scope,
		maxPkesk: scope === 'storage' ? LIMITS.maxOwnerStorageRecipients : LIMITS.maxExternalRecipients,
		allowNoise: true,
		maxOutput: LIMITS.maxImportDecompressedBytes,
		maxRatio: LIMITS.maxImportExpansionRatio,
		maxSigs: MAX_SIGNATURES
	};
}

export type Verification = Awaited<ReturnType<openpgp.Message<Uint8Array<ArrayBuffer>>['verify']>>[number];

export interface Opened {
	data: Uint8Array | string;
	signatures: Verification[];
	profile: string;
}

export interface OpenArgs {
	entry?: Entry;
	profileId?: string;
	scope: Scope;
	message: Uint8Array | string;
	decryptionKeys: openpgp.PrivateKey | openpgp.PrivateKey[];
	verificationKeys?: openpgp.PublicKey[];
	format?: 'binary' | 'utf8';
}

async function bytesOf(message: Uint8Array | string): Promise<Uint8Array> {
	if (typeof message !== 'string') return message;
	let data: unknown;
	try {
		({ data } = await openpgp.unarmor(message, { ...openpgp.config }));
	} catch (err) {
		throw new PgpProfileError('malformed', err instanceof Error ? err.message : 'armor');
	}
	if (data instanceof Uint8Array) return data;
	return new Uint8Array(await new Response(data as ReadableStream<Uint8Array>).arrayBuffer());
}

export async function open(args: OpenArgs): Promise<Opened> {
	const raw = await bytesOf(args.message);
	if (args.scope === 'external') {
		return openWith(raw, importPolicy('external'), PROFILE_EXTERNAL, args);
	}
	if (args.entry === 'strict') {
		const s = suiteFor(args.profileId ?? MAIL_CLASSIC);
		return openWith(raw, strictPolicy(s, args.scope), s.profile, args);
	}
	const outer = scanOuter(raw, importPolicy(args.scope));
	for (const s of [suiteFor(MAIL_PQ), suiteFor(MAIL_CLASSIC)]) {
		if (conforms(outer, s)) {
			return openWith(raw, strictPolicy(s, args.scope), s.profile, args);
		}
	}
	return openWith(raw, importPolicy(args.scope), '', args);
}

function concat(parts: Uint8Array[]): Uint8Array {
	let n = 0;
	for (const p of parts) n += p.byteLength;
	const out = new Uint8Array(n);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.byteLength;
	}
	return out;
}

function libraryReason(err: unknown, policy: ReadPolicy): PgpProfileError {
	if (err instanceof PgpProfileError) return err;
	const msg = err instanceof Error ? err.message : String(err);
	if (/maximum decompressed message size/i.test(msg)) {
		return new PgpProfileError('resource_limit', msg, { limit: 'size' });
	}
	if (/not allowed in this context: compressedData/i.test(msg)) {
		return policy.strict
			? violation(policy, 'compression', 'nested compressed packet')
			: new PgpProfileError('resource_limit', msg, { limit: 'nesting' });
	}
	if (/no decryption key|session key decryption failed|error decrypting session key|no matching key|key data integrity/i.test(msg)) {
		return new PgpProfileError('no_matching_key', msg);
	}
	if (/modification detected|authentication tag|tag mismatch|integrity|unexpected end|stream ended/i.test(msg)) {
		return new PgpProfileError('integrity', msg);
	}
	if (/unsupported|unknown (packet|algorithm)/i.test(msg)) {
		return new PgpProfileError('unsupported', msg);
	}
	if (/grammar/i.test(msg)) return violation(policy, 'grammar', msg);
	return new PgpProfileError('malformed', msg);
}

function historicalProfile(outer: Outer, keys: openpgp.PrivateKey[]): string {
	if (outer.seipd.version === 2) return LEGACY_SEIPD_V2;
	const ours = new Set(keys.flatMap((k) => k.getKeys().map((sub) => sub.getKeyID().toHex().toLowerCase())));
	const used = outer.pkesks.find((k) => ours.has(hex(k.keyId)));
	return used?.algorithm === ALGO_ECDH ? LEGACY_CURVE25519 : LEGACY_V4;
}

async function openWith(raw: Uint8Array, policy: ReadPolicy, profile: string, args: OpenArgs): Promise<Opened> {
	if (policy.strict && !canDecrypt(profile)) {
		throw new PgpProfileError('profile_violation', `${profile} is withdrawn`, { field: 'profile' });
	}
	const outer = scanOuter(raw, policy);
	const config = readConfig();
	const keys = Array.isArray(args.decryptionKeys) ? args.decryptionKeys : [args.decryptionKeys];
	try {
		const message = await openpgp.readMessage({ binaryMessage: arrayBufferBytes(concat([...outer.pkeskBytes, outer.seipdBytes])), config });
		const decrypted = await message.decrypt(keys, undefined, undefined, undefined, config);
		const compressed = decrypted.packets.filterByTag(openpgp.enums.packet.compressedData).length > 0;
		if (compressed && policy.strict) throw violation(policy, 'compression', 'compressed packet');
		const inner = compressed ? decrypted.unwrapCompressed() : decrypted;
		const literalAt = inner.packets.indexOfTag(openpgp.enums.packet.literalData);
		if (literalAt.length !== 1) throw violation(policy, 'grammar', 'no literal data');
		const leading = inner.packets.indexOfTag(openpgp.enums.packet.signature).filter((i) => i < literalAt[0]).length;
		const ops = inner.packets.indexOfTag(openpgp.enums.packet.onePassSignature).length;
		if (leading > 0 && (policy.strict || ops > 0 || leading > policy.maxSigs)) {
			throw violation(policy, 'grammar', 'signature before literal data');
		}
		if (ops > policy.maxSigs) throw violation(policy, 'signatures', `more than ${policy.maxSigs}`);
		if (policy.strict && ops > 1) {
			const algorithms = inner.packets
				.filterByTag(openpgp.enums.packet.onePassSignature)
				.map((p) => (p as unknown as { publicKeyAlgorithm: number }).publicKeyAlgorithm);
			if (!dualSignerSet(algorithms)) throw violation(policy, 'signatures', 'not one classical and one composite signature');
		}
		const { data, signatures } = await openpgp.verify({
			message: decrypted,
			verificationKeys: args.verificationKeys ?? [],
			expectSigned: false,
			format: 'binary',
			config
		});
		const bytes = data as Uint8Array;
		if (policy.maxOutput > 0 && bytes.byteLength > policy.maxOutput) {
			throw new PgpProfileError('resource_limit', 'literal size', { limit: 'size' });
		}
		if (compressed && policy.maxRatio > 0 && bytes.byteLength > RATIO_FLOOR && bytes.byteLength > policy.maxRatio * raw.byteLength) {
			throw new PgpProfileError('resource_limit', 'expansion ratio', { limit: 'ratio' });
		}
		if (signatures.length > policy.maxSigs) throw violation(policy, 'signatures', `more than ${policy.maxSigs}`);
		return {
			data: args.format === 'binary' ? bytes : textOf(bytes),
			signatures: args.verificationKeys?.length ? signatures : [],
			profile: profile || historicalProfile(outer, keys)
		};
	} catch (err) {
		throw libraryReason(err, policy);
	}
}

function textOf(bytes: Uint8Array): string {
	return new TextDecoder().decode(bytes).replace(/\r\n/g, '\n');
}
