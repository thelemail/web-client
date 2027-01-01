import { recoveryReason } from '$core/recovery/reason';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
	const { accountId } = await parent();
	return { reason: await recoveryReason(accountId) };
};
