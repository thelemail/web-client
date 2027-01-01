import { getCryptoState } from '$core/api/productKeys';

export type RecoveryReason = 'older' | 'none';

export async function recoveryReason(accountId: string): Promise<RecoveryReason | null> {
	try {
		const { credentials } = await getCryptoState(accountId);
		return credentials.some((c) => c.method === 'recovery' && c.state === 'active') ? 'older' : 'none';
	} catch (err) {
		console.warn('recovery: the current phrase could not be read', err);
		return null;
	}
}
