import { SECRET_WRAP } from '../../interop/generated/profile-ids';
import { decodeCanonical, encodeCanonical } from '../productkeys/canonical';
import { b64encode, bytesEqual, requireUuid } from '../productkeys/encoding';
import { transcriptHash } from '../productkeys/envelope';
import { fail } from '../productkeys/errors';
import { bin, exact, hash, id, str } from '../productkeys/fields';
import type { Slot } from '../secretwrap/secretwrap';
import { openSlot, parseSlot, sealSlot } from '../secretwrap/secretwrap';
import type { MigrationBinding } from './statement';
import { bindingFields, digest, effectsOf } from './statement';

const DESCRIPTOR_TYPE = 'thelemail-passkey-credential/v1';
const DESCRIPTOR_DOMAIN = 'thelemail/passkey-credential/v1';
const STAGED_TYPE = 'thelemail-passkey-staged/v1';
const STAGED_DOMAIN = 'thelemail/passkey-staged/v1';
const PURPOSE = 'passkey-amk';
const SLOT_REVISION = 1;
const MAX_WEBAUTHN_ID = 1023;
const MAX_MASTER_KEY_ID = 32;
const RP_ID = /^[a-z0-9.-]{1,253}$/;
const DESCRIPTOR_FIELDS = ['type', 'accountId', 'credentialId', 'slotId', 'rpId', 'webauthnCredentialId', 'publicKeyHash', 'prfInput', 'purpose'];

export const PRF_BYTES = 32;

export interface PasskeyDescriptor {
	accountId: string;
	credentialId: string;
	slotId: string;
	rpId: string;
	webauthnCredentialId: Uint8Array;
	publicKeyHash: Uint8Array;
	prfInput: Uint8Array;
}

export interface PasskeySlotEpochs {
	amkEpoch: number;
	credentialGeneration: number;
	createdAuthEpoch: number;
}

export interface PasskeyStagedHashes {
	credentialHash: Uint8Array;
	wrapperHash: Uint8Array;
	masterKeyId: Uint8Array;
	headHash: Uint8Array;
}

export function encodePasskeyDescriptor(d: PasskeyDescriptor): Uint8Array {
	if (!RP_ID.test(d.rpId)) fail('malformed', 'relying party');
	if (d.webauthnCredentialId.length === 0 || d.webauthnCredentialId.length > MAX_WEBAUTHN_ID) fail('malformed', 'webauthn credential id');
	return encodeCanonical({
		type: DESCRIPTOR_TYPE,
		accountId: requireUuid(d.accountId),
		credentialId: requireUuid(d.credentialId),
		slotId: requireUuid(d.slotId),
		rpId: d.rpId,
		webauthnCredentialId: b64encode(d.webauthnCredentialId),
		publicKeyHash: digest(d.publicKeyHash, 'public key hash'),
		prfInput: digest(d.prfInput, 'prf input', PRF_BYTES),
		purpose: PURPOSE
	});
}

export function parsePasskeyDescriptor(raw: Uint8Array): PasskeyDescriptor {
	const o = exact(decodeCanonical(raw, SECRET_WRAP.maxBytes), DESCRIPTOR_FIELDS);
	if (str(o, 'type') !== DESCRIPTOR_TYPE || str(o, 'purpose') !== PURPOSE) fail('malformed', 'passkey type or purpose');
	const d = {
		accountId: id(o, 'accountId'),
		credentialId: id(o, 'credentialId'),
		slotId: id(o, 'slotId'),
		rpId: str(o, 'rpId'),
		webauthnCredentialId: bin(o, 'webauthnCredentialId'),
		publicKeyHash: hash(o, 'publicKeyHash'),
		prfInput: bin(o, 'prfInput', PRF_BYTES)
	};
	encodePasskeyDescriptor(d);
	return d;
}

export function passkeyHash(d: PasskeyDescriptor): Promise<Uint8Array> {
	return transcriptHash(DESCRIPTOR_DOMAIN, encodePasskeyDescriptor(d));
}

async function slotOf(d: PasskeyDescriptor, epochs: PasskeySlotEpochs): Promise<Slot> {
	return {
		purpose: PURPOSE,
		accountId: d.accountId,
		slotId: d.slotId,
		credentialId: d.credentialId,
		revision: SLOT_REVISION,
		credentialConfigDigest: await passkeyHash(d),
		amkEpoch: epochs.amkEpoch,
		credentialGeneration: epochs.credentialGeneration,
		createdAuthEpoch: epochs.createdAuthEpoch
	};
}

function checkOutput(prfOutput: Uint8Array): void {
	if (prfOutput.length !== PRF_BYTES) fail('malformed', 'prf output length');
}

export async function sealPasskeySlot(prfOutput: Uint8Array, d: PasskeyDescriptor, epochs: PasskeySlotEpochs, amk: Uint8Array): Promise<Uint8Array> {
	checkOutput(prfOutput);
	return sealSlot(prfOutput, await slotOf(d, epochs), amk);
}

export async function openPasskeySlot(prfOutput: Uint8Array, d: PasskeyDescriptor, wrapper: Uint8Array): Promise<Uint8Array> {
	checkOutput(prfOutput);
	return openSlot(prfOutput, wrapper, await slotOf(d, parseSlot(wrapper)));
}

export function encodePasskeyStaged(accountId: string, m: MigrationBinding, s: PasskeyStagedHashes): Uint8Array {
	if (!effectsOf(m.kind).passkey) fail('malformed', 'staged kind');
	if (s.masterKeyId.length === 0 || s.masterKeyId.length > MAX_MASTER_KEY_ID) fail('malformed', 'master key id');
	return encodeCanonical({
		type: STAGED_TYPE,
		...bindingFields(accountId, m),
		credentialHash: digest(s.credentialHash, 'credential hash'),
		wrapperHash: digest(s.wrapperHash, 'wrapper hash'),
		masterKeyId: b64encode(s.masterKeyId),
		headHash: digest(s.headHash, 'head hash')
	});
}

export function passkeyStagedDigest(accountId: string, m: MigrationBinding, s: PasskeyStagedHashes): Promise<Uint8Array> {
	return transcriptHash(STAGED_DOMAIN, encodePasskeyStaged(accountId, m, s));
}

export function samePasskey(a: Pick<PasskeyDescriptor, 'webauthnCredentialId' | 'prfInput'>, b: Pick<PasskeyDescriptor, 'webauthnCredentialId' | 'prfInput'>): boolean {
	return bytesEqual(a.webauthnCredentialId, b.webauthnCredentialId) && bytesEqual(a.prfInput, b.prfInput);
}
