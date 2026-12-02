import { keystore } from '$core/keystore/keystore-client';
import type { GetPublicKeyResponse } from '$core/keystore/protocol';

export async function storageKey(accountId: string): Promise<GetPublicKeyResponse> {
	const pq = await keystore.getPublicKey({ accountId, scope: 'internal-pq' });
	return pq.ok ? pq : keystore.getPublicKey({ accountId });
}
