import { DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED } from '../directory/signing-key';
import { prepareDirectorySigners } from '../directory/signers';
import { heldLogFloor } from '../directory/tlog/index-idb';
import { trustLogEpochs } from '../directory/tlog/live-policy';
import { TLOG_POLICY } from '../directory/tlog/policy';
import { denyNewWrites, restrictProfiles } from '../keystore/restrictions';
import { POLICY_ANCHOR } from './anchor';
import { PolicyClient } from './client';
import { policyStore } from './store';
import { decodeAnchor } from './update';

const FILES = '/v1/crypto/policy/files/';
const FETCH_TIMEOUT_MS = 15_000;

async function fetchFile(path: string, maxBytes: number): Promise<Uint8Array | null> {
	const res = await fetch(`${FILES}${path}`, {
		credentials: 'omit',
		cache: path === 'timestamp.json' ? 'no-store' : 'default',
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
	});
	if (res.status === 404) return null;
	if (!res.ok) throw new Error(`${path} answered ${res.status}`);
	if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new Error(`${path} is too large`);
	return new Uint8Array(await res.arrayBuffer());
}

export function createPolicyClient(): PolicyClient {
	const { root } = POLICY_ANCHOR;
	if (root === null) throw new Error('this build has no policy root');
	if (!TLOG_POLICY) throw new Error('a policy root needs PUBLIC_TLOG_POLICY');
	denyNewWrites();
	return new PolicyClient({
		anchor: decodeAnchor({ ...POLICY_ANCHOR, root }, DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED, TLOG_POLICY),
		store: policyStore,
		fetchFile,
		logFloor: heldLogFloor,
		install: async ({ document, directory, log }, nowSeconds) => {
			const trustSigners = await prepareDirectorySigners(directory.active, directory.revoked);
			trustSigners();
			trustLogEpochs(log);
			restrictProfiles(document.profiles, nowSeconds);
		}
	});
}
