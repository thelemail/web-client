import type * as openpgp from 'openpgp';
import { bytesToHex } from '$core/keys/encode';
import { keyMaterialDigest } from '$core/keys/keyMaterial';
import { b64decode, bytesEqual, keyId, sha256 } from '$core/keystore/productkeys/encoding';
import { transcriptHash } from '$core/keystore/productkeys/envelope';
import type { Delegation } from '$core/keystore/productkeys/manifests';
import { DOMAIN, parseDelegation } from '$core/keystore/productkeys/manifests';
import { fingerprintBytes, parsePublicKey, validateProfile, verifyTranscript } from '$core/keystore/productkeys/pgp';
import { PROFILE } from '$core/keystore/productkeys/profiles';
import { DirectoryVerificationError } from './errors';
import { parseProductStatement } from './productStatement';
import { DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX } from './signing-key';
import type { TlogConsistencyProof } from './tlog/verify-tlog';

export interface MailIdentityInput {
	authorityKey: string;
	authorityEpoch: number;
	delegations: { revision: number; record: string; signature: string }[];
	statement: string;
	statementSignature: string;
	statementTlogProof?: string;
	statementTlogConsistency?: TlogConsistencyProof;
}

export interface MailIdentityMark {
	authorityEpoch: number;
	delegationRevision: number;
}

const invalid = (requested: string, why: string): never => {
	throw new DirectoryVerificationError('mail_identity_invalid', why, { requestedAddress: requested });
};

function bytes(requested: string, s: string): Uint8Array {
	try {
		return b64decode(s);
	} catch {
		return invalid(requested, 'mail identity field is not base64');
	}
}

export function mailIdentityStatement(input: MailIdentityInput, accountId: string, requested: string): Uint8Array {
	const raw = bytes(requested, input.statement);
	const s = parseProductStatement(raw);
	if (!s) return invalid(requested, 'mail identity statement is not canonical');
	if (s.signingKeyFingerprint !== DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX.toLowerCase() || s.accountId !== accountId || s.product !== 'app') {
		invalid(requested, 'mail identity statement does not name this account');
	}
	return raw;
}

async function chain(input: MailIdentityInput, accountId: string, requested: string): Promise<{ current: Delegation; record: Uint8Array; signature: Uint8Array; hash: Uint8Array }> {
	if (input.delegations.length === 0 || input.delegations.length > 256) invalid(requested, 'mail delegation history is empty');
	let previous: Uint8Array | null = null;
	let current: Delegation | null = null;
	let record: Uint8Array = new Uint8Array();
	let signature: Uint8Array = new Uint8Array();
	for (const [i, d] of input.delegations.entries()) {
		record = bytes(requested, d.record);
		signature = bytes(requested, d.signature);
		let parsed: Delegation;
		try {
			parsed = parseDelegation(record);
		} catch {
			return invalid(requested, 'mail delegation is malformed');
		}
		if (d.revision !== i + 1 || parsed.delegationRevision !== i + 1 || parsed.accountId !== accountId || parsed.product !== 'app') {
			invalid(requested, 'mail delegation history has a gap');
		}
		const link = parsed.previousDelegationHash;
		if ((previous === null) !== (link === null) || (previous && link && !bytesEqual(previous, link))) {
			invalid(requested, 'mail delegation history does not chain');
		}
		previous = await transcriptHash(DOMAIN.delegation, record);
		current = parsed;
	}
	return { current: current!, record, signature, hash: previous! };
}

export async function checkMailIdentity(
	input: MailIdentityInput,
	accountId: string,
	statementRaw: Uint8Array,
	servedKey: openpgp.Key,
	servedArmored: string,
	requested: string
): Promise<MailIdentityMark> {
	const s = parseProductStatement(statementRaw)!;
	const { current, record, signature, hash } = await chain(input, accountId, requested);
	const authorityRaw = bytes(requested, input.authorityKey);
	let authority: openpgp.Key;
	try {
		authority = await parsePublicKey(authorityRaw);
		await validateProfile(PROFILE.accountAuthority, authority);
	} catch {
		return invalid(requested, 'account authority key is not usable');
	}
	if (current.authorityEpoch !== input.authorityEpoch || current.authorityKeyId !== keyId(accountId, fingerprintBytes(authority))) {
		invalid(requested, 'mail delegation names another authority');
	}
	try {
		await verifyTranscript(DOMAIN.delegation, record, signature, authority);
	} catch {
		return invalid(requested, 'mail delegation signature does not verify');
	}
	if (
		s.delegationHash !== bytesToHex(hash) ||
		s.delegationRevision !== current.delegationRevision ||
		s.authorityEpoch !== input.authorityEpoch ||
		s.authorityKeyDigest !== bytesToHex(await sha256(authorityRaw)) ||
		s.signingKeyDigest !== bytesToHex(current.recipientPublicKeyDigest)
	) {
		invalid(requested, 'mail identity statement does not match the served delegation');
	}
	const servedFp = bytesToHex(fingerprintBytes(servedKey));
	if (current.recipientKeyId !== keyId(accountId, fingerprintBytes(servedKey))) {
		throw new DirectoryVerificationError('fingerprint_mismatch', 'mail delegation names another key', {
			requestedAddress: requested,
			servedKeyFingerprint: servedFp
		});
	}
	let digest: Uint8Array;
	try {
		digest = await keyMaterialDigest(servedArmored);
	} catch {
		digest = new Uint8Array();
	}
	if (!bytesEqual(digest, current.recipientPublicKeyDigest)) {
		throw new DirectoryVerificationError('key_material_mismatch', 'served key material differs from the key the account delegated', {
			requestedAddress: requested,
			servedKeyFingerprint: servedFp
		});
	}
	return { authorityEpoch: current.authorityEpoch, delegationRevision: current.delegationRevision };
}

export function markBefore(a: MailIdentityMark, b: MailIdentityMark): boolean {
	return a.authorityEpoch < b.authorityEpoch || (a.authorityEpoch === b.authorityEpoch && a.delegationRevision < b.delegationRevision);
}
