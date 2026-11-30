import { PROFILES } from '../interop/generated/profiles';

export type MailProfileId = 'mail-classic-v1' | 'mail-pq-v1';

function algorithm(id: MailProfileId, name: 'signatureAlgorithm' | 'encryptionAlgorithm'): number {
	const value = Number(PROFILES[id].parameters.find((p) => p.name === name)?.value);
	if (!Number.isInteger(value)) {
		throw new Error(`${id} has no ${name}`);
	}
	return value;
}

export interface MailShape {
	readonly profile: MailProfileId;
	readonly sign: number;
	readonly encrypt: number;
}

export const MAIL_SHAPES: readonly MailShape[] = (['mail-classic-v1', 'mail-pq-v1'] as const).map((profile) => ({
	profile,
	sign: algorithm(profile, 'signatureAlgorithm'),
	encrypt: algorithm(profile, 'encryptionAlgorithm')
}));

export const ALGO_MLDSA65_ED25519 = algorithm('mail-pq-v1', 'signatureAlgorithm');
export const ALGO_MLKEM768_X25519 = algorithm('mail-pq-v1', 'encryptionAlgorithm');

export function mailShapeFor(profile: MailProfileId): MailShape {
	const shape = MAIL_SHAPES.find((s) => s.profile === profile);
	if (!shape) {
		throw new Error(`${profile} is not a mail key profile`);
	}
	return shape;
}
