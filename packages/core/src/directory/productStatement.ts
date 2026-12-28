const STATEMENT_TYPE = 'thelemail-product-identity-statement/v1';
const STATEMENT_FIELDS = [
	'accountId',
	'authorityEpoch',
	'authorityKeyDigest',
	'delegationHash',
	'delegationRevision',
	'issuedAt',
	'product',
	'signingKeyDigest',
	'signingKeyFingerprint',
	'type',
	'version'
] as const;

export interface ProductStatement {
	accountId: string;
	authorityEpoch: number;
	authorityKeyDigest: string;
	delegationHash: string;
	delegationRevision: number;
	product: string;
	signingKeyDigest: string;
	signingKeyFingerprint: string;
	version: number;
}

export function parseProductStatement(raw: Uint8Array): ProductStatement | null {
	let text: string;
	let o: Record<string, unknown>;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
		o = JSON.parse(text);
	} catch {
		return null;
	}
	if (!o || typeof o !== 'object' || Object.keys(o).length !== STATEMENT_FIELDS.length) return null;
	const canon = JSON.stringify(Object.fromEntries(STATEMENT_FIELDS.map((k) => [k, o[k]])));
	if (canon !== text || o.type !== STATEMENT_TYPE) return null;
	return o as unknown as ProductStatement;
}

export function productLabel(product: string, accountId: string): string {
	return `product:${product}:${accountId.toLowerCase()}`;
}
