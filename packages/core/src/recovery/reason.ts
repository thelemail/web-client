import { getCryptoState } from '$core/api/productKeys';
import { passwordResetNoted } from './reset-notice';

export type RecoveryReason = 'older' | 'none' | 'reset';

export async function recoveryReason(accountId: string): Promise<RecoveryReason | null> {
	if (passwordResetNoted(accountId)) return 'reset';
	try {
		const { credentials } = await getCryptoState(accountId);
		return credentials.some((c) => c.method === 'recovery' && c.state === 'active') ? 'older' : 'none';
	} catch (err) {
		console.warn('recovery: the current phrase could not be read', err);
		return null;
	}
}
