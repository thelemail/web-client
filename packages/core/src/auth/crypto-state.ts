import type { CryptoStateResponse } from '$core/api/productKeys';
import { getCryptoState } from '$core/api/productKeys';
import type { AliasKeyGrant } from '$core/api/aliases';
import type { AccountKeyListResponse } from '$core/api/types';
import { ApiCallError } from '$core/api/types';
import { b64ToText } from '$core/keys/encode';
import type { PrepareProductKeysArgs } from '$core/keystore/protocol';
import { b64decode } from '$core/keystore/productkeys/encoding';
import type { Availability } from '$core/keystore/productkeys/productBundle';

export async function loadCryptoState(
	accountId: string,
	keyScope: 'external' | 'internal-pq' = 'external'
): Promise<{ state: CryptoStateResponse; events: Uint8Array[] }> {
	const state = await getCryptoState(accountId, undefined, keyScope);
	const events = state.history.events.map(b64decode);
	let cursor = state.history.nextCursor;
	while (cursor) {
		const page = await getCryptoState(accountId, cursor, keyScope);
		events.push(...page.history.events.map(b64decode));
		cursor = page.history.nextCursor;
	}
	return { state, events };
}

export interface LoadedPQHistory {
	state: CryptoStateResponse;
	events: Uint8Array[];
}

export async function loadPQHistory(accountId: string): Promise<LoadedPQHistory | null> {
	try {
		return await loadCryptoState(accountId, 'internal-pq');
	} catch (err) {
		if (err instanceof ApiCallError && err.status === 422 && err.envelope?.error?.code === 'key_rotation_unavailable') return null;
		throw err;
	}
}

function pqArgs(pq: LoadedPQHistory | null): PrepareProductKeysArgs['pq'] {
	if (!pq) return undefined;
	return {
		historyEventCount: pq.state.scope.historyEventCount,
		keyHistoryRoot: b64decode(pq.state.scope.keyHistoryRoot),
		historyEvents: pq.events,
		availability: pq.state.keys.map((k) => ({ keyId: k.keyId, state: k.privateState as Availability }))
	};
}

export function conversionArgs(
	accountId: string,
	state: CryptoStateResponse,
	events: Uint8Array[],
	keys: AccountKeyListResponse,
	aliases: AliasKeyGrant[],
	pq: LoadedPQHistory | null = null
): PrepareProductKeysArgs {
	const pqHistory = pqArgs(pq);
	return {
		...(pqHistory ? { pq: pqHistory } : {}),
		accountId,
		scope: { ...state.scope, keyHistoryRoot: b64decode(state.scope.keyHistoryRoot) },
		sessionEpoch: state.sessionEpoch,
		previousHeadHash: state.head?.version === 1 ? b64decode(state.head.headHash) : null,
		credentialHashes: state.credentials.filter((c) => c.state === 'active' && c.recordHash).map((c) => b64decode(c.recordHash!)),
		slotHashes: state.slots.filter((s) => s.state === 'active').map((s) => b64decode(s.wrapperHash)),
		historyEvents: events,
		availability: state.keys.map((k) => ({ keyId: k.keyId, state: k.privateState as Availability })),
		accountKeys: keys.keys
			.filter((k) => (k.scope ?? 'external') === 'external')
			.map((k) => ({ armoredEncrypted: k.encryptedPrivateKey || null, isCurrent: k.isCurrent })),
		aliasKeys: aliases.map((g) => ({ aliasId: g.aliasAccountId, keyVersion: g.keyVersion, wrappedPrivateKey: b64ToText(g.wrappedPrivateKey) }))
	};
}
