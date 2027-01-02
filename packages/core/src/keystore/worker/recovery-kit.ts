import * as openpgp from 'openpgp';
import { arrayBufferBytes } from '../../keys/bytes';
import type {
	AssembleRecoveryKitArgs,
	CheckRecoveryKitArgs,
	CreateRecoveryKitArgs,
	CreateRecoveryKitResponse,
	ExportRecoveryKitArgs,
	ExportRecoveryKitResponse,
	OpenRecoveryKitArgs,
	RecoveryKitRefusal,
	RecoveryKitResponse,
	RecoveryKitSummary,
	RefreshRecoveryKitArgs,
	RefreshRecoveryKitResponse
} from '../protocol';
import { ProductKeysError } from '../productkeys/errors';
import { parseHeadV2 } from '../productkeys/head';
import { RecoveryKitError, refuse } from '../recoverykit/errors';
import { readSources, type KitSources } from '../recoverykit/format';
import { assembleKit, checkKit, clearKit, createKit, lockKeys, openKit, refreshKit, type KitContents } from '../recoverykit/kit';
import { acceptHead } from './account-head';
import type { VaultState } from './state';
import { vaults } from './state';

async function summarize(contents: KitContents): Promise<RecoveryKitSummary> {
	const { header, manifest, head } = contents;
	try {
		return {
			kitId: header.kitId,
			accountId: header.accountId,
			origin: header.origin,
			createdAt: header.createdAt,
			snapshotRevision: manifest.snapshotRevision,
			capturedAt: manifest.capturedAt,
			stateRevision: head.stateRevision,
			keyEpoch: head.keyEpoch,
			headHash: manifest.headHash,
			sha256: contents.sha256,
			evidence: contents.evidence,
			keys: await Promise.all(
				contents.keys.map(async ({ material, keyId, purpose, keyEpoch }) => ({
					keyId,
					purpose,
					keyEpoch,
					fingerprint: material ? (await openpgp.readPrivateKey({ binaryKey: arrayBufferBytes(material) })).getFingerprint() : null
				}))
			)
		};
	} finally {
		clearKit(contents);
	}
}

async function refusing<T extends { ok: true }>(run: () => Promise<T>): Promise<T | RecoveryKitRefusal> {
	try {
		return await run();
	} catch (err) {
		if (err instanceof RecoveryKitError) return { ok: false, code: err.code, message: err.message };
		if (err instanceof ProductKeysError) return { ok: false, code: 'head', message: err.message };
		throw err;
	}
}

function withVault<T extends { ok: true }>(accountId: string, run: (v: VaultState, amk: Uint8Array) => Promise<T>): Promise<T | RecoveryKitRefusal> {
	const v = vaults.get(accountId);
	if (!v) return Promise.resolve({ ok: false, code: 'locked' });
	const amk = v.masterKey;
	if (!amk) return Promise.resolve({ ok: false, code: 'unsupported' });
	return refusing(() => run(v, amk));
}

function acceptSources(v: VaultState, value: unknown): KitSources {
	const sources = readSources(value);
	if (parseHeadV2(sources.headEnvelope.head).accountId !== v.accountId) refuse('context', 'head belongs to another account');
	return sources;
}

export function handleCreateRecoveryKit(args: CreateRecoveryKitArgs): Promise<CreateRecoveryKitResponse> {
	return withVault(args.accountId, async (v, amk) => {
		const sources = acceptSources(v, args.sources);
		const { pkg, phrase, contents } = await createKit(amk, args.origin, sources, args.phrase);
		const summary = await summarize(contents);
		await acceptHead(v, sources.headEnvelope.head, v.headVerified);
		return { ok: true, pkg, phrase, summary };
	});
}

async function nextPackage(v: VaultState, value: unknown, make: (sources: KitSources) => Promise<{ pkg: Uint8Array; contents: KitContents }>) {
	const sources = acceptSources(v, value);
	const { pkg, contents } = await make(sources);
	const summary = await summarize(contents);
	await acceptHead(v, sources.headEnvelope.head, v.headVerified);
	return { ok: true as const, pkg, summary };
}

export function handleRefreshRecoveryKit(args: RefreshRecoveryKitArgs): Promise<RefreshRecoveryKitResponse> {
	return withVault(args.accountId, (v, amk) => nextPackage(v, args.sources, (sources) => refreshKit(amk, args.previous, sources)));
}

export function handleAssembleRecoveryKit(args: AssembleRecoveryKitArgs): Promise<RefreshRecoveryKitResponse> {
	return withVault(args.accountId, (v, amk) => nextPackage(v, args.sources, (sources) => assembleKit(amk, args.wrapper, sources)));
}

export function handleCheckRecoveryKit(args: CheckRecoveryKitArgs): Promise<RecoveryKitResponse> {
	return withVault(args.accountId, async (v, amk) => {
		const summary = await summarize(await checkKit(args.pkg, amk));
		if (summary.accountId !== v.accountId) refuse('context', 'package belongs to another account');
		return { ok: true, summary };
	});
}

export function handleOpenRecoveryKit(args: OpenRecoveryKitArgs): Promise<RecoveryKitResponse> {
	return refusing(async () => ({ ok: true, summary: await summarize(await openKit(args.pkg, args.phrase)) }));
}

export function handleExportRecoveryKit(args: ExportRecoveryKitArgs): Promise<ExportRecoveryKitResponse> {
	return refusing(async () => {
		const contents = await openKit(args.pkg, args.phrase);
		try {
			return { ok: true, keys: await lockKeys(contents, args.passphrase) };
		} finally {
			clearKit(contents);
		}
	});
}
