import * as openpgp from 'openpgp';
import { arrayBufferBytes } from '../keys/bytes';
import { directoryKeys } from './signers';

export async function signedByDirectory(
	raw: Uint8Array,
	signature: Uint8Array,
	use: 'current' | 'history' = 'current'
): Promise<boolean> {
	const result = await openpgp.verify({
		message: await openpgp.createMessage({ binary: arrayBufferBytes(raw) }),
		signature: await openpgp.readSignature({ binarySignature: arrayBufferBytes(signature) }),
		verificationKeys: await directoryKeys(use)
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
