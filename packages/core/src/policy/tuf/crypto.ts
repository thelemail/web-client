import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { bytesFromBase64, bytesToHex } from '../../directory/tlog/bytes';

type KeyType = 'ec' | 'ed25519';

interface PublicKey {
	asymmetricKeyType: KeyType;
	asymmetricKeyDetails: { namedCurve?: string };
	raw: Uint8Array;
}

const EC_PUBLIC_KEY = '301306072a8648ce3d0201';
const P256_CURVE = '06082a8648ce3d030107';

const SPKI: { type: KeyType; prefix: string; size: number; namedCurve?: string }[] = [
	{ type: 'ec', prefix: `3059${EC_PUBLIC_KEY}${P256_CURVE}034200`, size: 65, namedCurve: 'prime256v1' },
	{ type: 'ed25519', prefix: '302a300506032b6570032100', size: 32 }
];

const PEM = /^-----BEGIN PUBLIC KEY-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END PUBLIC KEY-----\s*$/;

function derOf(key: string | { key: Uint8Array }): Uint8Array {
	if (typeof key !== 'string') return key.key;
	const body = PEM.exec(key)?.[1];
	if (!body) throw new Error('malformed public key');
	return bytesFromBase64(body.replace(/[\r\n]/g, ''));
}

function createPublicKey(key: string | { key: Uint8Array }): PublicKey {
	const der = derOf(key);
	const hex = bytesToHex(der);
	const kind = SPKI.find((k) => hex.startsWith(k.prefix) && der.length === k.prefix.length / 2 + k.size);
	if (!kind) throw new Error('unsupported public key');
	const raw = der.slice(-kind.size);
	if (kind.type === 'ec') p256.Point.fromBytes(raw).assertValidity();
	return { asymmetricKeyType: kind.type, asymmetricKeyDetails: { namedCurve: kind.namedCurve }, raw };
}

function verify(algorithm: string | undefined, data: Uint8Array, { key }: { key: PublicKey }, signature: Uint8Array): boolean {
	if (key.asymmetricKeyType === 'ed25519') {
		return algorithm === undefined && ed25519.verify(signature, data, key.raw, { zip215: false });
	}
	return algorithm === 'sha256' && p256.verify(signature, data, key.raw, { format: 'der', lowS: false, prehash: true });
}

function createHash(algorithm: string) {
	const hash = { sha256, sha512 }[algorithm]?.create();
	if (!hash) throw new Error(`unsupported hash ${algorithm}`);
	const digester = {
		update(data: Uint8Array) {
			hash.update(new Uint8Array(data));
			return digester;
		},
		digest: () => bytesToHex(hash.digest())
	};
	return digester;
}

export default { constants: { RSA_PKCS1_PSS_PADDING: 6 }, createHash, createPublicKey, verify };

export function publicKeyId(value: string): string {
	return value.startsWith('-----') ? bytesToHex(createPublicKey(value).raw) : value.toLowerCase();
}
