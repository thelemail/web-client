import { platform } from '$platform';
import { requireKeyChanges, requireSending } from './live';
import { cryptoPolicyError } from './messages';

async function gate(check: () => Promise<void>): Promise<void> {
	if (platform.keystoreChannel) return;
	try {
		await check();
	} catch (e) {
		throw (e instanceof Error && cryptoPolicyError(e.message)) || e;
	}
}

export const mayChangeKeys = () => gate(requireKeyChanges);

export const maySend = () => gate(requireSending);
