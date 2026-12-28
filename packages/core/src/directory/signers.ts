import * as openpgp from 'openpgp';
import { DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX, DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED } from './signing-key';

interface SignerKeys {
	active: openpgp.PublicKey[];
	all: openpgp.PublicKey[];
}

interface Signers {
	newest: string;
	active: ReadonlySet<string>;
	all: ReadonlySet<string>;
	keys: () => Promise<SignerKeys>;
}

const readKeys = (armored: string[]) =>
	Promise.all(armored.map(async (armoredKey) => (await openpgp.readKey({ armoredKey })) as openpgp.PublicKey));

let pinnedKeys: Promise<SignerKeys> | null = null;

function pinned(): Signers {
	const fingerprint = DIRECTORY_SIGNING_KEY_FINGERPRINT_HEX.toLowerCase();
	return {
		newest: fingerprint,
		active: new Set([fingerprint]),
		all: new Set([fingerprint]),
		keys: () => (pinnedKeys ??= readKeys([DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED]).then((active) => ({ active, all: active })))
	};
}

let accepted: Signers | null = null;

const trusted = () => accepted ?? pinned();

export async function prepareDirectorySigners(active: string[], revoked: string[]): Promise<() => void> {
	const [current, retired] = await Promise.all([readKeys(active), readKeys(revoked)]);
	const keys: SignerKeys = { active: current, all: [...current, ...retired] };
	const fingerprints = keys.all.map((key) => key.getFingerprint().toLowerCase());
	const next: Signers = {
		newest: fingerprints[current.length - 1],
		active: new Set(fingerprints.slice(0, current.length)),
		all: new Set(fingerprints),
		keys: async () => keys
	};
	return () => {
		accepted = next;
	};
}

export function trustPinnedDirectorySigner(): void {
	accepted = null;
}

export const directorySignerFingerprint = () => trusted().newest;
export const isDirectorySigner = (fingerprint: string) => trusted().active.has(fingerprint.toLowerCase());
export const wasDirectorySigner = (fingerprint: string) => trusted().all.has(fingerprint.toLowerCase());

export async function directoryKeys(use: 'current' | 'history'): Promise<openpgp.PublicKey[]> {
	const keys = await trusted().keys();
	return use === 'current' ? keys.active : keys.all;
}
