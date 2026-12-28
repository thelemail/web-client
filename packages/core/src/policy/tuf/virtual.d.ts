declare module 'virtual:tuf-metadata' {
	export * from 'tuf-js/dist/store';
	export { BadVersionError, EqualVersionError, ExpiredMetadataError } from 'tuf-js/dist/error';
	export { LengthOrHashMismatchError, UnsignedMetadataError } from '@tufjs/models/dist/error';
	export { publicKeyId } from './crypto';
	export const Buffer: { from(source: Uint8Array): import('node:buffer').Buffer };
}
