import {
	getStagedPasskey,
	passkeyTargetComplete,
	passkeyTargetInit,
	proveCredential,
	registerMigrationPasskey,
	stagePasskey,
	startPasskeyEnrolment,
	startPasskeyRemoval,
	type CredentialMigration,
	type PasskeyEnrolmentStarted,
	type RegisteredPasskey
} from '$core/api/credentialMigrations';
import { loadCommittedBundles } from '$core/auth/product-keys';
import { keystore } from '$core/keystore/keystore-client';
import { bytesToBase64Url } from '$core/keystore/opaque-params';
import { b64decode } from '$core/keystore/productkeys/encoding';
import type { EnrolledPasskey } from '$core/keystore/protocol';
import { activate, abandonMigration, CredentialMigrationError, guarded, headState, recordMigration, required, resend, settleHead, type MigrationTicket } from './credential-migration';
import { knownPasskeys } from './known-passkeys';
import { webauthnFailure } from './webauthn';
import { createPrfCredential, evaluatePrf, forgetUnknownCredential, getPrfAssertion, type PrfEvaluation } from './webauthn-prf';

export type PasskeyStep = 'create' | 'evaluate' | 'confirm' | 'done';

export class PasskeyCannotUnlockError extends Error {
	constructor() {
		super('the passkey returned no prf output');
		this.name = 'PasskeyCannotUnlockError';
	}
}

export function expectOwnRp(rpId: string): void {
	if (rpId !== window.location.hostname) throw new CredentialMigrationError('refused', 'the server names another relying party');
}

function ticketOf(accountId: string, migration: CredentialMigration, grant: string): MigrationTicket {
	return { accountId, kind: migration.kind, migrationId: migration.migrationId, grant };
}

interface Opened {
	ticket: MigrationTicket;
	start: PasskeyEnrolmentStarted;
}

interface Created {
	passkey: EnrolledPasskey;
	evaluation: PrfEvaluation;
}

export class PasskeyEnrolment {
	next: PasskeyStep = 'create';
	name = '';
	#opened: Opened | null = null;
	#created: Created | null = null;

	constructor(
		readonly accountId: string,
		readonly pausedId?: string
	) {}

	async advance(): Promise<PasskeyStep> {
		const opened = (this.#opened ??= await this.#open());
		try {
			if (this.next === 'create') this.next = await this.#create(opened);
			else if (this.next === 'evaluate') this.next = await this.#evaluate(opened);
			else if (this.next === 'confirm') this.next = await this.#confirm(opened);
		} catch (err) {
			if (!webauthnFailure(err)) await this.#fail(err);
			throw err;
		}
		return this.next;
	}

	async abandon(): Promise<void> {
		const opened = this.#opened;
		if (!opened || this.next === 'done') return;
		this.#opened = null;
		await abandonMigration(opened.ticket);
		this.#discardCredential(opened);
	}

	async #open(): Promise<Opened> {
		const { accountId } = this;
		await settleHead(accountId);
		const operationId = crypto.randomUUID();
		const start = await resend(() => startPasskeyEnrolment(accountId, operationId, this.pausedId));
		const ticket = ticketOf(accountId, start.started.migration, start.started.migrationGrant);
		recordMigration(ticket);
		return guarded(ticket, async () => {
			expectOwnRp(start.rpId);
			if (!!start.resumed !== !!this.pausedId) throw new CredentialMigrationError('refused', 'the server opened another enrolment');
			return { ticket, start };
		});
	}

	async #create({ ticket, start }: Opened): Promise<PasskeyStep> {
		const prfInput = b64decode(start.prfInput);
		if (start.resumed) {
			this.#created = this.#createdFrom(start, start.resumed, prfInput);
			return this.#evaluate({ ticket, start });
		}
		const { credential, prfOutput, prfRefused } = await createPrfCredential(start.publicKey, prfInput);
		const registered = await resend(() => registerMigrationPasskey(ticket.migrationId, ticket.grant, this.name, credential));
		this.#created = this.#createdFrom(start, registered, prfInput);
		if (prfRefused) throw new PasskeyCannotUnlockError();
		if (!prfOutput) return 'evaluate';
		return this.#stage(ticket, start, prfOutput);
	}

	#createdFrom(start: PasskeyEnrolmentStarted, registered: RegisteredPasskey, prfInput: Uint8Array): Created {
		return {
			passkey: { ...registered, prfInput: start.prfInput },
			evaluation: { credentialId: bytesToBase64Url(b64decode(registered.webauthnCredentialId)), prfInput }
		};
	}

	async #evaluate({ ticket, start }: Opened): Promise<PasskeyStep> {
		const prfOutput = await evaluatePrf(start.rpId, this.#created!.evaluation);
		if (!prfOutput) throw new PasskeyCannotUnlockError();
		return this.#stage(ticket, start, prfOutput);
	}

	async #stage(ticket: MigrationTicket, start: PasskeyEnrolmentStarted, prfOutput: Uint8Array<ArrayBuffer>): Promise<PasskeyStep> {
		const { accountId } = this;
		const successor = await headState(accountId).catch((err) => {
			prfOutput.fill(0);
			throw err;
		});
		const migration = { ...start.started.migration, slotId: start.slotId, rpId: start.rpId };
		const { staged } = required(await keystore.passkeyStage({ accountId, migration, passkey: this.#created!.passkey, prfOutput, successor }));
		await resend(() => stagePasskey(ticket.migrationId, ticket.grant, staged));
		return 'confirm';
	}

	async #confirm({ ticket, start }: Opened): Promise<PasskeyStep> {
		const { accountId } = this;
		const { evaluation } = this.#created!;
		const { publicKey } = await passkeyTargetInit(ticket.migrationId, ticket.grant);
		const { credential, prfOutput } = await getPrfAssertion(publicKey, [evaluation]);
		if (!prfOutput) throw new PasskeyCannotUnlockError();
		const target = await passkeyTargetComplete(ticket.migrationId, ticket.grant, credential);
		const { descriptor, staged } = await resend(() => getStagedPasskey(ticket.migrationId, target.grant));
		const secretBundles = await loadCommittedBundles(accountId, staged.head);
		const proved = required(
			await keystore.passkeyVerify({ accountId, migration: start.started.migration, descriptor, staged, prfOutput, secretBundles, challenge: target.challenge })
		);
		await resend(() => proveCredential(ticket.migrationId, target.grant, proved.proof, proved.signature));
		await activate(ticket, ticket.grant);
		knownPasskeys.remember(accountId, evaluation);
		return 'done';
	}

	#discardCredential({ start }: Opened): void {
		if (this.#created && !start.resumed) forgetUnknownCredential(start.rpId, this.#created.evaluation.credentialId);
		this.#created = null;
	}

	async #fail(err: unknown): Promise<void> {
		const opened = this.#opened!;
		this.#opened = null;
		this.next = 'create';
		if (err instanceof CredentialMigrationError && err.reason === 'unknown_outcome') {
			this.#created = null;
			return;
		}
		await abandonMigration(opened.ticket);
		this.#discardCredential(opened);
	}
}

export async function removePasskey(accountId: string, passkeyId: string): Promise<void> {
	await settleHead(accountId);
	const operationId = crypto.randomUUID();
	const started = await resend(() => startPasskeyRemoval(accountId, operationId, passkeyId));
	const ticket = ticketOf(accountId, started.migration, started.migrationGrant);
	recordMigration(ticket);
	await guarded(ticket, async () => {
		const removed = started.removedPasskeys?.find((p) => p.passkeyId === passkeyId);
		if (!removed) throw new CredentialMigrationError('refused', 'the server removes another passkey');
		const { staged } = required(await keystore.passkeyRemove({ accountId, migration: started.migration, removed, successor: await headState(accountId) }));
		await resend(() => stagePasskey(ticket.migrationId, ticket.grant, staged));
		await activate(ticket, ticket.grant);
	});
}
