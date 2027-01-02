export class PasskeyUnlockError extends Error {
	constructor(options?: ErrorOptions) {
		super('the passkey did not open the account', options);
		this.name = 'PasskeyUnlockError';
	}
}
