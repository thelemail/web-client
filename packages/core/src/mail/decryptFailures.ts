import { reportDecryptFailures } from '$core/api/me';
import type { DecryptFailure } from '$core/api/types';
import { keystore } from '$core/keystore/keystore-client';

type Kind = DecryptFailure['kind'];
type Profile = DecryptFailure['profile'];

const REPORTED = new Set(['invalid_ciphertext', 'no_matching_key', 'profile_violation', 'unsupported', 'trailing_data', 'resource_limit', 'unknown']);
const FLUSH_DELAY_MS = 15_000;
const MAX_SEEN = 5_000;
const MAX_GROUPS = 20;
const MAX_COUNT = 1_000;

const seen = new Set<string>();
const pending = new Map<string, Map<string, DecryptFailure>>();
let timer: ReturnType<typeof setTimeout> | null = null;

export function previewItem(encryptedPreviewB64: string): string {
	return `${encryptedPreviewB64.length}:${encryptedPreviewB64.slice(0, 48)}:${encryptedPreviewB64.slice(-48)}`;
}

export async function profileFor(accountId: string, keyFingerprintHex?: string): Promise<Profile> {
	const hint = keyFingerprintHex?.toLowerCase();
	if (!hint) return 'unknown';
	const list = await keystore.listAccountKeys({ accountId }).catch(() => null);
	const key = list?.ok ? list.keys.find((k) => k.fingerprintHex.toLowerCase() === hint) : undefined;
	if (!key) return 'unknown';
	return key.scope === 'internal-pq' ? 'mail-pq-v1' : 'mail-classic-v1';
}

export function noteDecryptFailure(accountId: string, kind: Kind, code: string, item: string, keyFingerprintHex?: string): void {
	if (!REPORTED.has(code)) return;
	const id = `${accountId}\u0000${kind}\u0000${item}`;
	if (seen.has(id)) return;
	if (seen.size >= MAX_SEEN) seen.clear();
	seen.add(id);
	void profileFor(accountId, keyFingerprintHex).then((profile) => add(accountId, { profile, kind, count: 1 }));
}

function add(accountId: string, failure: DecryptFailure): void {
	let groups = pending.get(accountId);
	if (!groups) {
		groups = new Map();
		pending.set(accountId, groups);
	}
	const key = `${failure.profile}:${failure.kind}`;
	const current = groups.get(key);
	if (current) current.count = Math.min(MAX_COUNT, current.count + failure.count);
	else groups.set(key, { ...failure });
	timer ??= setTimeout(flush, FLUSH_DELAY_MS);
}

function flush(): void {
	timer = null;
	const batches = [...pending];
	pending.clear();
	for (const [accountId, groups] of batches) {
		const failures = [...groups.values()].slice(0, MAX_GROUPS);
		void reportDecryptFailures({ failures }, accountId).catch(() => undefined);
	}
}
