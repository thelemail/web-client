import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readKey } from 'openpgp';

const KEY_PATH = 'trust-roots/directory-signing-key.asc';
const POLICY_PATH = 'trust-roots/tlog-policy.json';
const OFFICIAL_PATH = 'trust-roots/official-sender.json';
const ADDRESS = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const ANCHOR_PATH = 'trust-roots/policy-anchor.json';
const MODES = new Set(['monitor', 'enforce']);

const failures = [];

function parseCosignatureKey(vkey) {
	if (typeof vkey !== 'string') return 'is not a string';
	const first = vkey.indexOf('+');
	const second = first < 0 ? -1 : vkey.indexOf('+', first + 1);
	if (first <= 0 || second < 0) return 'is malformed';
	const name = vkey.slice(0, first);
	const hash = vkey.slice(first + 1, second);
	const encoded = vkey.slice(second + 1);
	if (/\s/.test(name)) return 'is malformed';
	const key = Buffer.from(encoded, 'base64');
	if (key.length !== 33 || key.toString('base64') !== encoded) return 'has an invalid key encoding';
	if (key[0] !== 0x04) return 'is not a cosignature/v1 key';
	const digest = createHash('sha256').update(`${name}\n`).update(key).digest('hex').slice(0, 8);
	if (digest !== hash) return 'has a mismatched key hash';
	return { name, publicKey: key.subarray(1).toString('hex') };
}

function read(path) {
	const text = readFileSync(path, 'utf8');
	if (text.trim().length === 0) throw new Error(`${path} is empty`);
	return text;
}

try {
	const key = await readKey({ armoredKey: read(KEY_PATH) });
	if (key.isPrivate()) failures.push(`${KEY_PATH} is a private key and must never be committed`);
	const expiry = await key.getExpirationTime();
	if (expiry !== Infinity && (expiry === null || expiry.getTime() <= Date.now())) {
		failures.push(`${KEY_PATH} is expired or unusable`);
	}
	console.log(`directory signer: ${key.getFingerprint()} (${key.getUserIDs().join(', ')})`);
} catch (err) {
	failures.push(`${KEY_PATH}: ${err.message}`);
}

try {
	const policy = JSON.parse(read(POLICY_PATH));
	for (const field of ['origin', 'logVerifierKey', 'vrfPublicKey', 'mode']) {
		if (typeof policy[field] !== 'string' || policy[field].length === 0) {
			failures.push(`${POLICY_PATH}: ${field} is missing or empty`);
		}
	}
	if (!MODES.has(policy.mode)) {
		failures.push(`${POLICY_PATH}: mode must be one of ${[...MODES].join(', ')}`);
	}
	const witnessKeys = new Map();
	const witnessNames = new Set();
	if (!Array.isArray(policy.witnessVerifierKeys)) {
		failures.push(`${POLICY_PATH}: witnessVerifierKeys must be an array`);
	} else {
		for (const vkey of policy.witnessVerifierKeys) {
			const witness = parseCosignatureKey(vkey);
			if (typeof witness === 'string') {
				failures.push(`${POLICY_PATH}: witness key ${JSON.stringify(vkey)} ${witness}`);
				continue;
			}
			if (witnessNames.has(witness.name)) {
				failures.push(`${POLICY_PATH}: witness name ${witness.name} is listed more than once`);
			}
			witnessNames.add(witness.name);
			const clash = witnessKeys.get(witness.publicKey);
			if (clash) {
				failures.push(`${POLICY_PATH}: witnesses ${clash} and ${witness.name} share a signing key`);
				continue;
			}
			witnessKeys.set(witness.publicKey, witness.name);
		}
	}
	if (!Number.isInteger(policy.witnessThreshold) || policy.witnessThreshold < 0) {
		failures.push(`${POLICY_PATH}: witnessThreshold must be a non-negative integer`);
	}
	if (policy.witnessThreshold > witnessKeys.size) {
		failures.push(`${POLICY_PATH}: witnessThreshold exceeds the number of distinct witness keys`);
	}
	if (!Number.isInteger(policy.maxCosignatureAgeSeconds) || policy.maxCosignatureAgeSeconds <= 0) {
		failures.push(`${POLICY_PATH}: maxCosignatureAgeSeconds must be a positive integer`);
	}
	const lost = policy.lost ?? [];
	if (!Array.isArray(lost)) {
		failures.push(`${POLICY_PATH}: lost must be an array`);
	} else {
		for (const entry of lost) {
			const hash = Buffer.from(String(entry?.recordHash), 'base64');
			if (!Number.isInteger(entry?.index) || entry.index < 0 || hash.length !== 32) {
				failures.push(`${POLICY_PATH}: ${JSON.stringify(entry)} is not a lost entry`);
			}
		}
	}
	console.log(`transparency log: ${policy.origin} (${policy.mode})`);
} catch (err) {
	failures.push(`${POLICY_PATH}: ${err.message}`);
}

try {
	const official = JSON.parse(read(OFFICIAL_PATH));
	if (!Array.isArray(official.addresses) || official.addresses.length === 0) {
		failures.push(`${OFFICIAL_PATH}: addresses must be a non-empty array`);
	} else {
		for (const addr of official.addresses) {
			if (typeof addr !== 'string' || addr !== addr.toLowerCase() || !ADDRESS.test(addr)) {
				failures.push(`${OFFICIAL_PATH}: ${JSON.stringify(addr)} is not a lowercase email address`);
			}
		}
	}
	if (typeof official.displayName !== 'string' || official.displayName.length === 0) {
		failures.push(`${OFFICIAL_PATH}: displayName is missing or empty`);
	}
	if (!Array.isArray(official.fingerprints) || official.fingerprints.length === 0) {
		failures.push(`${OFFICIAL_PATH}: fingerprints must be a non-empty array`);
	}
	if (!Array.isArray(official.keys) || official.keys.length === 0) {
		failures.push(`${OFFICIAL_PATH}: keys must be a non-empty array`);
	} else {
		const stated = new Set(official.fingerprints ?? []);
		if (stated.size !== official.keys.length) {
			failures.push(`${OFFICIAL_PATH}: one fingerprint is required per key`);
		}
		for (const armoredKey of official.keys) {
			try {
				const key = await readKey({ armoredKey });
				if (key.isPrivate()) {
					failures.push(`${OFFICIAL_PATH} carries a private key and must never be committed`);
				}
				const expiry = await key.getExpirationTime();
				if (expiry !== Infinity && (expiry === null || expiry.getTime() <= Date.now())) {
					failures.push(`${OFFICIAL_PATH}: key ${key.getFingerprint()} is expired or unusable`);
				}
				const fp = key.getFingerprint().toLowerCase();
				if (!stated.has(fp)) {
					failures.push(`${OFFICIAL_PATH}: key ${fp} is not listed in fingerprints`);
				}
				console.log(`official sender: ${fp} (${key.getUserIDs().join(', ')})`);
			} catch (err) {
				failures.push(`${OFFICIAL_PATH}: ${err.message}`);
			}
		}
	}
} catch (err) {
	failures.push(`${OFFICIAL_PATH}: ${err.message}`);
}

try {
	const anchor = JSON.parse(read(ANCHOR_PATH));
	if (typeof anchor.domain !== 'string' || anchor.domain.length === 0) {
		failures.push(`${ANCHOR_PATH}: domain is missing or empty`);
	}
	if (!Number.isInteger(anchor.minPolicyVersion) || anchor.minPolicyVersion < 1) {
		failures.push(`${ANCHOR_PATH}: minPolicyVersion must be a positive integer`);
	}
	if (anchor.root !== null) {
		const { signed } = JSON.parse(Buffer.from(String(anchor.root), 'base64').toString('utf8'));
		if (signed?._type !== 'root') failures.push(`${ANCHOR_PATH}: root is not root metadata`);
		if (!(Date.parse(signed?.expires) > Date.now())) failures.push(`${ANCHOR_PATH}: root is expired`);
		if ((signed?.roles?.root?.threshold ?? 0) < 2) failures.push(`${ANCHOR_PATH}: root needs two signatures or more`);
	}
	console.log(`crypto policy: ${anchor.domain} (${anchor.root === null ? 'off' : 'on'})`);
} catch (err) {
	failures.push(`${ANCHOR_PATH}: ${err.message}`);
}

if (failures.length > 0) {
	console.error('Trust roots are not usable:');
	for (const f of failures) console.error(`  ${f}`);
	process.exit(1);
}
