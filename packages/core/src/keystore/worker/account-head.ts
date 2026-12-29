import type { CheckAccountHeadArgs, CheckAccountHeadResponse, KeystoreCommand } from '../protocol';
import { advanceHeadMark, getHeadMark, requireNoHeadMark } from '../headmarks/store';
import { fail, ProductKeysError } from '../productkeys/errors';
import { verifyHeadMac } from '../productkeys/head';
import { headCandidate } from '../productkeys/headMark';
import type { VaultState } from './state';
import { vaults } from './state';

const HEAD_GATED: ReadonlySet<KeystoreCommand> = new Set<KeystoreCommand>([
	'prepareKeyRotation',
	'reformatKeyWithUids',
	'opaquePasswordChangeStart',
	'credentialTargetStart',
	'opaqueRecoverySetupStart'
]);

export async function acceptHead(v: VaultState, raw: Uint8Array, logged = true): Promise<void> {
	try {
		await advanceHeadMark(await headCandidate(raw));
		v.headVerified = logged;
	} catch (err) {
		v.headVerified = false;
		throw err;
	}
}

export function awaitsHeadCheck(cmd: KeystoreCommand, args: unknown): boolean {
	if (!HEAD_GATED.has(cmd)) return false;
	const v = vaults.get((args as { accountId?: string } | undefined)?.accountId ?? '');
	return !!v && !v.headVerified;
}

export async function handleCheckAccountHead(args: CheckAccountHeadArgs): Promise<CheckAccountHeadResponse> {
	const v = vaults.get(args.accountId);
	if (!v) return { status: 'held' };
	try {
		if (!args.head) {
			await requireNoHeadMark(args.accountId);
			v.headVerified = args.logged;
			return { status: args.logged ? 'verified' : 'unconfirmed' };
		}
		if (!v.masterKey) return { status: 'held' };
		await verifyHeadMac(v.masterKey, args.accountId, args.head.raw, args.head.mac);
		const next = await headCandidate(args.head.raw);
		if (next.mark.accountId !== args.accountId) fail('context', 'head belongs to another account');
		await acceptHead(v, args.head.raw, args.logged);
		return { status: args.logged ? 'verified' : 'unconfirmed' };
	} catch (err) {
		v.headVerified = false;
		if (!(err instanceof ProductKeysError)) {
			console.warn('keystore: account head could not be recorded', err);
			return { status: 'held' };
		}
		const enforced = (await getHeadMark(args.accountId).catch(() => null)) !== null;
		return { status: 'refused', reason: err.code, enforced };
	}
}
