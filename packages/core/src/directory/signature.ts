import * as openpgp from 'openpgp';
import { arrayBufferBytes } from '../keys/bytes';
import { DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED } from './signing-key';

let cachedSigningKey: openpgp.PublicKey | null = null;

async function loadSigningKey(): Promise<openpgp.PublicKey> {
	cachedSigningKey ??= (await openpgp.readKey({ armoredKey: DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED })) as openpgp.PublicKey;
	return cachedSigningKey;
}

export async function signedByDirectory(raw: Uint8Array, signature: Uint8Array): Promise<boolean> {
	const result = await openpgp.verify({
		message: await openpgp.createMessage({ binary: arrayBufferBytes(raw) }),
		signature: await openpgp.readSignature({ binarySignature: arrayBufferBytes(signature) }),
		verificationKeys: await loadSigningKey()
	});
	for (const sig of result.signatures) {
		try {
			await sig.verified;
			return true;
		} catch {
			continue;
		}
	}
	return false;
}
