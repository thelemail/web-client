import * as openpgp from 'openpgp';
import { requireCreate } from '../keystore/registry';
import type { MailProfileId } from './mailShapes';

export const V6_KEY_CONFIG: openpgp.PartialConfig = { v6Keys: true, aeadProtect: true };

export interface GenerateKeyOptions {
	userIDs: openpgp.UserID[];
	date: Date;
	subkeys?: openpgp.SubkeyOptions[];
	keyExpirationTime?: number;
}

export async function generateMailKey(profile: MailProfileId, options: GenerateKeyOptions) {
	requireCreate(profile);
	return openpgp.generateKey({
		type: profile === 'mail-pq-v1' ? 'pqc' : 'curve25519',
		...options,
		format: 'object',
		config: V6_KEY_CONFIG
	});
}

function configFor(key: openpgp.Key): openpgp.PartialConfig | undefined {
	return key.keyPacket.version === 6 ? V6_KEY_CONFIG : undefined;
}

export function lockKey(privateKey: openpgp.PrivateKey, passphrase: string) {
	return openpgp.encryptKey({ privateKey, passphrase, config: configFor(privateKey) });
}

export function reformatWithUserIDs(privateKey: openpgp.PrivateKey, userIDs: openpgp.UserID[]) {
	return openpgp.reformatKey({
		privateKey,
		userIDs,
		date: privateKey.getCreationTime(),
		format: 'object',
		config: configFor(privateKey)
	});
}

export function uidCertificationsPostdateCreation(key: openpgp.Key): boolean {
	const created = key.getCreationTime().getTime();
	return key.users.some((u) => u.selfCertifications.some((sig) => (sig.created?.getTime() ?? 0) > created));
}
