/// <reference lib="webworker" />

import { requirePolicy } from '../policy/live';
import type {
	CredentialEnrollStartArgs,
	CredentialTargetAbandonArgs,
	CredentialTargetCommitArgs,
	CredentialTargetStageArgs,
	CredentialTargetStartArgs,
	CredentialTargetVerifyArgs,
	PasskeyRemoveArgs,
	PasskeyStageArgs,
	PasskeyUnlockArgs,
	PasskeyVerifyArgs,
	CheckAccountHeadArgs,
	ClearArgs,
	DisablePersistentArgs,
	EnrollPersistentArgs,
	InvalidatePersistedVaultArgs,
	KeystoreCommand,
	LockArgs,
	OpaqueAbandonOperationArgs,
	OpaqueCompleteLoginUnlockArgs,
	OpaqueCompleteRecoveryUnlockArgs,
	OpaqueFinalizeRegisterArgs,
	OpaqueFinishAmkRotationArgs,
	OpaqueFinishAuthArgs,
	OpaqueFinishRegistrationArgs,
	OpaquePrepareAmkRotationArgs,
	OpaqueStartAuthArgs,
	OpaqueStartRegistrationArgs,
	CommitReformattedKeyArgs,
	PrepareProductKeysArgs,
	PrepareSuccessorHeadArgs,
	PrepareKeyRotationArgs,
	CommitKeyRotationArgs,
	AbandonKeyRotationArgs,
	LoadAccountKeysArgs,
	GetPublicKeyArgs,
	ListAccountKeysArgs,
	CheckRecoveryKitArgs,
	AssembleRecoveryKitArgs,
	CreateRecoveryKitArgs,
	RotationStageArgs,
	RotationVerifyArgs,
	ExportRecoveryKitArgs,
	OpenRecoveryKitArgs,
	RefreshRecoveryKitArgs,
	ReadProductKeysArgs,
	ReformatKeyWithUidsArgs,
	SealProductHandoffArgs,
	TryRestoreFromPersistentArgs,
	CompleteLoginUnlockArgs,
	CompleteRecoveryUnlockArgs,
	PrepareCredentialResetArgs,
	PrepareRecoveryLoginArgs,
	VerifyRecoveryProofArgs,
	PrepareLoginArgs,
	VerifyLoginProofArgs
} from './protocol';
import { commandVaultModes } from './protocol';
import {
	handleClear,
	handleClearAll,
	handleLock,
	handleStatus,
	opaqueOps,
	pendingFlows,
	ports,
	vaults
} from './worker/state';
import {
	handleOpaqueAbandonOperation,
	handleOpaqueCompleteLoginUnlock,
	handleOpaqueCompleteRecoveryUnlock,
	handleOpaqueFinalizeRegister,
	handleOpaqueFinishAmkRotation,
	handleOpaqueFinishAuth,
	handleOpaqueFinishRegistration,
	handleOpaquePrepareAmkRotation,
	handleOpaqueStartAuth,
	handleOpaqueStartRegistration
} from './worker/opaque-account';
import {
	handleAbandonLogin,
	handleCompleteLoginUnlock,
	handlePrepareLogin,
	handleVerifyLoginProof
} from './worker/srp-login';
import {
	handleCompleteRecoveryUnlock,
	handleDiscardRecovery,
	handlePrepareCredentialReset,
	handlePrepareRecoveryLogin,
	handleVerifyRecoveryProof
} from './worker/srp-recovery';
import {
	handleDisablePersistent,
	handleEnrollPersistent,
	handleInvalidatePersistedVault,
	handleTryRestoreFromPersistent
} from './worker/vault-persist';
import { awaitsHeadCheck, handleCheckAccountHead } from './worker/account-head';
import { credentialHeads, handlePrepareProductKeys, handlePrepareSuccessorHead, handleReadProductKeys, handleSealProductHandoff } from './worker/product-keys';
import { newPhrase } from './recoverykit/kit';
import { handleRotationCommit, handleRotationStage, handleRotationVerify } from './worker/rotation-ops';
import { handleAssembleRecoveryKit, handleCheckRecoveryKit, handleCreateRecoveryKit, handleExportRecoveryKit, handleOpenRecoveryKit, handleRefreshRecoveryKit } from './worker/recovery-kit';
import { handleCommitReformattedKey, handleReformatKeyWithUids } from './worker/uid-ops';
import {
	handleAbandonKeyRotation,
	handleCommitKeyRotation,
	handleGetAccountPublicKey,
	handleListAccountKeys,
	handleLoadAccountKeys,
	handleLoadRecoveryKeys,
	handlePrepareKeyRotation
} from './worker/account-key-ops';
import {
	handleCredentialEnrollStart,
	handleCredentialResetStart,
	handleCredentialTargetAbandon,
	handleCredentialTargetCommit,
	handleCredentialTargetStage,
	handleCredentialTargetStart,
	handleCredentialTargetVerify,
	handleCredentialUpgradeStart
} from './worker/credential-ops';
import { handlePasskeyRemove, handlePasskeyStage, handlePasskeyUnlock, handlePasskeyVerify } from './worker/passkey-ops';
import type { RequestMessage } from './worker/serve';
import { respond, respondError } from './worker/serve';

declare const self: SharedWorkerGlobalScope;

export const AUTH_IDLE_MS = 15 * 60 * 1000;
const IDLE_SWEEP_MS = 30 * 1000;

let lastActivity = Date.now();

function commandAllowed(cmd: KeystoreCommand): boolean {
	return commandVaultModes[cmd]?.includes('auth') ?? false;
}

function idleClear(): void {
	opaqueOps.clear();
	pendingFlows.login = null;
	handleDiscardRecovery();
	for (const accountId of [...vaults.keys()]) handleLock({ accountId });
}

setInterval(() => {
	if (Date.now() - lastActivity >= AUTH_IDLE_MS) idleClear();
}, IDLE_SWEEP_MS);

async function dispatch(port: MessagePort, msg: RequestMessage) {
	try {
		if (!commandAllowed(msg.cmd)) {
			respondError(port, msg.id, new Error('command unavailable'));
			return;
		}
		if (msg.cmd !== 'status') {
			if (Date.now() - lastActivity >= AUTH_IDLE_MS) idleClear();
			lastActivity = Date.now();
		}
		if (awaitsHeadCheck(msg.cmd, msg.args)) {
			respondError(port, msg.id, new Error('account head is not verified'));
			return;
		}
		await requirePolicy(msg.cmd);
		switch (msg.cmd) {
			case 'status':
				respond(port, msg.id, await handleStatus());
				break;
			case 'touch':
				respond(port, msg.id, undefined);
				break;
			case 'opaqueStartRegistration':
				respond(
					port,
					msg.id,
					await handleOpaqueStartRegistration(msg.args as OpaqueStartRegistrationArgs)
				);
				break;
			case 'opaqueFinishRegistration':
				respond(
					port,
					msg.id,
					await handleOpaqueFinishRegistration(msg.args as OpaqueFinishRegistrationArgs)
				);
				break;
			case 'opaqueFinalizeRegister':
				respond(
					port,
					msg.id,
					await handleOpaqueFinalizeRegister(msg.args as OpaqueFinalizeRegisterArgs)
				);
				break;
			case 'prepareLogin':
				respond(port, msg.id, await handlePrepareLogin(msg.args as PrepareLoginArgs));
				break;
			case 'verifyLoginProof':
				respond(port, msg.id, handleVerifyLoginProof(msg.args as VerifyLoginProofArgs));
				break;
			case 'completeLoginUnlock':
				respond(port, msg.id, await handleCompleteLoginUnlock(msg.args as CompleteLoginUnlockArgs));
				break;
			case 'abandonLogin':
				handleAbandonLogin();
				respond(port, msg.id, undefined);
				break;
			case 'opaqueStartAuth':
				respond(port, msg.id, await handleOpaqueStartAuth(msg.args as OpaqueStartAuthArgs));
				break;
			case 'opaqueFinishAuth':
				respond(
					port,
					msg.id,
					await handleOpaqueFinishAuth(msg.args as OpaqueFinishAuthArgs)
				);
				break;
			case 'opaqueCompleteLoginUnlock':
				respond(
					port,
					msg.id,
					await handleOpaqueCompleteLoginUnlock(msg.args as OpaqueCompleteLoginUnlockArgs)
				);
				break;
			case 'opaqueAbandonOperation':
				handleOpaqueAbandonOperation(msg.args as OpaqueAbandonOperationArgs);
				respond(port, msg.id, undefined);
				break;
			case 'opaqueCompleteRecoveryUnlock':
				respond(
					port,
					msg.id,
					await handleOpaqueCompleteRecoveryUnlock(msg.args as OpaqueCompleteRecoveryUnlockArgs)
				);
				break;
			case 'opaquePrepareAmkRotation':
				respond(
					port,
					msg.id,
					await handleOpaquePrepareAmkRotation(msg.args as OpaquePrepareAmkRotationArgs)
				);
				break;
			case 'opaqueFinishAmkRotation':
				respond(
					port,
					msg.id,
					await handleOpaqueFinishAmkRotation(msg.args as OpaqueFinishAmkRotationArgs)
				);
				break;
			case 'credentialUpgradeStart':
				respond(port, msg.id, await handleCredentialUpgradeStart(msg.args as CredentialTargetStartArgs));
				break;
			case 'credentialEnrollStart':
				respond(port, msg.id, await handleCredentialEnrollStart(msg.args as CredentialEnrollStartArgs));
				break;
			case 'credentialResetStart':
				respond(port, msg.id, await handleCredentialResetStart(msg.args as CredentialTargetStartArgs));
				break;
			case 'loadRecoveryKeys':
				respond(port, msg.id, await handleLoadRecoveryKeys(msg.args as LoadAccountKeysArgs));
				break;
			case 'prepareRecoveryLogin':
				respond(port, msg.id, await handlePrepareRecoveryLogin(msg.args as PrepareRecoveryLoginArgs));
				break;
			case 'verifyRecoveryProof':
				respond(port, msg.id, handleVerifyRecoveryProof(msg.args as VerifyRecoveryProofArgs));
				break;
			case 'completeRecoveryUnlock':
				respond(port, msg.id, await handleCompleteRecoveryUnlock(msg.args as CompleteRecoveryUnlockArgs));
				break;
			case 'prepareCredentialReset':
				respond(port, msg.id, await handlePrepareCredentialReset(msg.args as PrepareCredentialResetArgs));
				break;
			case 'discardRecovery':
				handleDiscardRecovery();
				respond(port, msg.id, undefined);
				break;
			case 'credentialTargetStart':
				respond(port, msg.id, await handleCredentialTargetStart(msg.args as CredentialTargetStartArgs));
				break;
			case 'credentialTargetStage':
				respond(port, msg.id, await handleCredentialTargetStage(msg.args as CredentialTargetStageArgs, credentialHeads));
				break;
			case 'credentialTargetVerify':
				respond(port, msg.id, await handleCredentialTargetVerify(msg.args as CredentialTargetVerifyArgs, credentialHeads));
				break;
			case 'credentialTargetCommit':
				respond(port, msg.id, await handleCredentialTargetCommit(msg.args as CredentialTargetCommitArgs));
				break;
			case 'credentialTargetAbandon':
				handleCredentialTargetAbandon(msg.args as CredentialTargetAbandonArgs);
				respond(port, msg.id, undefined);
				break;
			case 'passkeyStage':
				respond(port, msg.id, await handlePasskeyStage(msg.args as PasskeyStageArgs, credentialHeads));
				break;
			case 'passkeyVerify':
				respond(port, msg.id, await handlePasskeyVerify(msg.args as PasskeyVerifyArgs, credentialHeads));
				break;
			case 'passkeyRemove':
				respond(port, msg.id, await handlePasskeyRemove(msg.args as PasskeyRemoveArgs, credentialHeads));
				break;
			case 'passkeyUnlock':
				respond(port, msg.id, await handlePasskeyUnlock(msg.args as PasskeyUnlockArgs));
				break;
			case 'invalidatePersistedVault':
				respond(
					port,
					msg.id,
					await handleInvalidatePersistedVault(msg.args as InvalidatePersistedVaultArgs)
				);
				break;
			case 'lock':
				handleLock(msg.args as LockArgs);
				respond(port, msg.id, undefined);
				break;
			case 'clear':
				respond(port, msg.id, await handleClear(msg.args as ClearArgs));
				break;
			case 'clearAll':
				respond(port, msg.id, await handleClearAll());
				break;
			case 'enrollPersistent':
				respond(
					port,
					msg.id,
					await handleEnrollPersistent(msg.args as EnrollPersistentArgs)
				);
				break;
			case 'tryRestoreFromPersistent':
				respond(
					port,
					msg.id,
					await handleTryRestoreFromPersistent(msg.args as TryRestoreFromPersistentArgs)
				);
				break;
			case 'disablePersistent':
				respond(
					port,
					msg.id,
					await handleDisablePersistent(msg.args as DisablePersistentArgs)
				);
				break;
			case 'checkAccountHead':
				respond(port, msg.id, await handleCheckAccountHead(msg.args as CheckAccountHeadArgs));
				break;
			case 'prepareProductKeys':
				respond(port, msg.id, await handlePrepareProductKeys(msg.args as PrepareProductKeysArgs));
				break;
			case 'prepareSuccessorHead':
				respond(port, msg.id, await handlePrepareSuccessorHead(msg.args as PrepareSuccessorHeadArgs));
				break;
			case 'readProductKeys':
				respond(port, msg.id, await handleReadProductKeys(msg.args as ReadProductKeysArgs));
				break;
			case 'sealProductHandoff':
				respond(port, msg.id, await handleSealProductHandoff(msg.args as SealProductHandoffArgs));
				break;
			case 'recoveryPhrase':
				respond(port, msg.id, newPhrase());
				break;
			case 'rotationStage':
				respond(port, msg.id, await handleRotationStage(msg.args as RotationStageArgs, credentialHeads));
				break;
			case 'rotationVerify':
				respond(port, msg.id, await handleRotationVerify(msg.args as RotationVerifyArgs, credentialHeads));
				break;
			case 'rotationCommit':
				respond(port, msg.id, await handleRotationCommit(msg.args as CredentialTargetCommitArgs));
				break;
			case 'assembleRecoveryKit':
				respond(port, msg.id, await handleAssembleRecoveryKit(msg.args as AssembleRecoveryKitArgs));
				break;
			case 'createRecoveryKit':
				respond(port, msg.id, await handleCreateRecoveryKit(msg.args as CreateRecoveryKitArgs));
				break;
			case 'refreshRecoveryKit':
				respond(port, msg.id, await handleRefreshRecoveryKit(msg.args as RefreshRecoveryKitArgs));
				break;
			case 'checkRecoveryKit':
				respond(port, msg.id, await handleCheckRecoveryKit(msg.args as CheckRecoveryKitArgs));
				break;
			case 'openRecoveryKit':
				respond(port, msg.id, await handleOpenRecoveryKit(msg.args as OpenRecoveryKitArgs));
				break;
			case 'exportRecoveryKit':
				respond(port, msg.id, await handleExportRecoveryKit(msg.args as ExportRecoveryKitArgs));
				break;
			case 'reformatKeyWithUids':
				respond(port, msg.id, await handleReformatKeyWithUids(msg.args as ReformatKeyWithUidsArgs));
				break;
			case 'getPublicKey':
				respond(port, msg.id, await handleGetAccountPublicKey(msg.args as GetPublicKeyArgs));
				break;
			case 'loadAccountKeys':
				respond(port, msg.id, await handleLoadAccountKeys(msg.args as LoadAccountKeysArgs));
				break;
			case 'listAccountKeys':
				respond(port, msg.id, handleListAccountKeys(msg.args as ListAccountKeysArgs));
				break;
			case 'prepareKeyRotation':
				respond(port, msg.id, await handlePrepareKeyRotation(msg.args as PrepareKeyRotationArgs));
				break;
			case 'commitKeyRotation':
				respond(port, msg.id, await handleCommitKeyRotation(msg.args as CommitKeyRotationArgs));
				break;
			case 'abandonKeyRotation':
				handleAbandonKeyRotation(msg.args as AbandonKeyRotationArgs);
				respond(port, msg.id, undefined);
				break;
			case 'commitReformattedKey':
				respond(port, msg.id, await handleCommitReformattedKey(msg.args as CommitReformattedKeyArgs));
				break;
			default:
				respondError(port, msg.id, `unknown command: ${msg.cmd}`);
		}
	} catch (err) {
		respondError(port, msg.id, err);
	}
}

self.onconnect = (event: MessageEvent) => {
	const port = event.ports[0];
	ports.add(port);
	port.onmessage = (ev: MessageEvent<RequestMessage>) => {
		void dispatch(port, ev.data);
	};
	port.start?.();
};
