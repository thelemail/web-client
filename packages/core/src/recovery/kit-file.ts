import { platform } from '$platform';
import { MAX_PACKAGE_BYTES } from '$core/keystore/recoverykit/format';
import { OfflineKitError } from './offline-kit';

export async function readKitFile(file: File): Promise<Uint8Array> {
	if (file.size > MAX_PACKAGE_BYTES) throw new OfflineKitError('too-large');
	return new Uint8Array(await file.arrayBuffer());
}

export function saveKitFile(pkg: Uint8Array, filename: string): Promise<void> {
	return platform.saveBlob(new Blob([pkg as BlobPart], { type: 'application/json' }), filename);
}
