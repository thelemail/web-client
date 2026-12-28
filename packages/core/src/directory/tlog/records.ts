import { lookupLogRecords } from '$core/api/accounts';
import { bytesFromBase64 } from './bytes';
import type { LoggedRecord } from './current';

export async function labelRecords(label: string): Promise<LoggedRecord[]> {
	const [, product, accountId] = /^product:([^:]+):(.+)$/.exec(label) ?? [];
	const { records } = await lookupLogRecords(product ? { accountId, product } : { email: label });
	return records.map((r) => ({
		index: r.index,
		record: bytesFromBase64(r.record),
		signature: bytesFromBase64(r.signature)
	}));
}
