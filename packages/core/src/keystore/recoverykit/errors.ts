import { ProductKeysError } from '../productkeys/errors';

export type RecoveryKitErrorCode =
	| 'phrase'
	| 'too-large'
	| 'malformed'
	| 'decrypt'
	| 'signature'
	| 'history'
	| 'epoch'
	| 'context'
	| 'passphrase'
	| 'contents';

export class RecoveryKitError extends Error {
	readonly code: RecoveryKitErrorCode;

	constructor(code: RecoveryKitErrorCode, detail?: string) {
		super(detail ? `recovery kit: ${code}: ${detail}` : `recovery kit: ${code}`);
		this.name = 'RecoveryKitError';
		this.code = code;
	}
}

export function refuse(code: RecoveryKitErrorCode, detail?: string): never {
	throw new RecoveryKitError(code, detail);
}

function translate(err: unknown, code: RecoveryKitErrorCode): never {
	if (err instanceof ProductKeysError) refuse(code, err.message);
	throw err;
}

export function as<T>(code: RecoveryKitErrorCode, run: () => T): T {
	try {
		return run();
	} catch (err) {
		translate(err, code);
	}
}

export async function asAsync<T>(code: RecoveryKitErrorCode, run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (err) {
		translate(err, code);
	}
}
