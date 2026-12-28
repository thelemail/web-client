import * as openpgp from 'openpgp';
import { bytesFromBase64 } from '../directory/tlog/bytes';
import { encodeCanonical } from '../keystore/productkeys/canonical';
import { arrayBufferBytes } from '../keys/bytes';
import type { DirectoryKeyEntry } from './document';
import { malformed, PolicyFailure } from './state';

const MAX_KEYS = 16;
const ENDORSEMENT_TYPE = 'thelemail-directory-key-endorsement/v1';

export interface DirectorySigners {
	active: string[];
	revoked: string[];
}

async function readDirectoryKey(armoredKey: string): Promise<openpgp.Key> {
	let key: openpgp.Key;
	try {
		key = await openpgp.readKey({ armoredKey });
	} catch (e) {
		throw new PolicyFailure('client_upgrade_required', `directory key: ${e instanceof Error ? e.message : 'unreadable'}`);
	}
	if (key.isPrivate()) throw malformed('directory key is private');
	return key;
}

async function isEndorsed(entry: DirectoryKeyEntry, chained: Map<string, openpgp.Key>): Promise<boolean> {
	const previousFingerprint = entry.endorsement?.previousFingerprint ?? '';
	const previous = chained.get(previousFingerprint);
	if (!entry.endorsement || !previous) return false;
	const payload = encodeCanonical({ type: ENDORSEMENT_TYPE, newFingerprint: entry.fingerprint, previousFingerprint });
	try {
		const { signatures } = await openpgp.verify({
			message: await openpgp.createMessage({ binary: arrayBufferBytes(payload) }),
			signature: await openpgp.readSignature({ binarySignature: arrayBufferBytes(bytesFromBase64(entry.endorsement.signature)) }),
			verificationKeys: previous
		});
		return signatures.length > 0 && (await signatures[0].verified);
	} catch {
		return false;
	}
}

export async function acceptDirectory(entries: DirectoryKeyEntry[], anchor: string): Promise<DirectorySigners> {
	const root = (await readDirectoryKey(anchor)).getFingerprint();
	if (entries.length === 0 || entries.length > MAX_KEYS) throw malformed('directory key count');
	const chained = new Map<string, openpgp.Key>();
	const signers: DirectorySigners = { active: [], revoked: [] };
	for (const entry of entries) {
		if (entry.status !== 'active' && entry.status !== 'revoked') {
			throw new PolicyFailure('client_upgrade_required', `directory key status ${entry.status}`);
		}
		const key = await readDirectoryKey(entry.publicKey);
		if (key.getFingerprint() !== entry.fingerprint) throw malformed('directory key fingerprint does not match its key');
		if (chained.has(entry.fingerprint)) throw malformed('directory key is listed twice');
		if (entry.fingerprint !== root) {
			if (chained.size === 0) continue;
			if (!(await isEndorsed(entry, chained))) throw new PolicyFailure('policy_directory_unendorsed', entry.fingerprint);
		}
		chained.set(entry.fingerprint, key);
		signers[entry.status].push(entry.publicKey);
	}
	if (chained.size === 0) {
		throw new PolicyFailure('policy_directory_unendorsed', 'the directory key this build trusts is not listed');
	}
	if (signers.active.length === 0) throw malformed('no active directory key');
	return signers;
}
