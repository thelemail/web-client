import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls = vi.hoisted(() => ({
	internal: [] as { input: Record<string, unknown>; opts: Record<string, unknown> }[],
	external: [] as Record<string, unknown>[],
	lookups: [] as string[],
	staleInternal: 0,
	staleExternal: 0,
	staleAccount: 0,
	failExternal: 0,
	aliasKeyLoads: [] as string[],
	accountKeyLoads: [] as string[],
	resolved: [] as { addresses: string[]; approved: unknown }[],
	keyless: new Set<string>()
}));

vi.mock('$core/stores/auth.svelte', () => ({ auth: { accountId: 'acct-me' } }));

vi.mock('$core/stores/aliasKeys.svelte', () => ({
	aliasKeys: {
		load: async (accountId: string) => {
			calls.aliasKeyLoads.push(accountId);
		}
	}
}));

vi.mock('$core/stores/accountKeys.svelte', () => ({
	accountKeys: {
		load: async (accountId: string) => {
			calls.accountKeyLoads.push(accountId);
		}
	}
}));

vi.mock('./send', () => {
	class SendError extends Error {
		code: string;
		constructor(code: string, message?: string) {
			super(message ?? code);
			this.code = code;
			this.name = 'SendError';
		}
	}
	return {
		SendError,
		encryptionDowngradeError: (address: string) => new SendError('encryption_downgrade', address),
		sendErrorFromApi: (e: unknown, fallback: string) =>
			new SendError('unknown', e instanceof Error ? e.message : fallback),
		sendInternalMessage: async (
			input: Record<string, unknown>,
			opts: Record<string, unknown> = {}
		) => {
			calls.internal.push({ input, opts });
			if (calls.staleInternal > 0) {
				calls.staleInternal--;
				throw new SendError('alias_key_stale', 'stale');
			}
			if (calls.staleAccount > 0) {
				calls.staleAccount--;
				throw new SendError('account_key_stale', 'stale');
			}
			if (input.scheduledAt) {
				return { messageId: undefined as unknown as string, storedAt: '' };
			}
			return { messageId: `internal-${calls.internal.length}`, storedAt: '2026-01-01T00:00:00Z' };
		}
	};
});

vi.mock('./sendExternal', () => ({
	resolveExternalKeys: async (
		recipients: { address: string }[],
		approved?: ReadonlyMap<string, string>
	) => {
		calls.resolved.push({ addresses: recipients.map((r) => r.address), approved });
		const { SendError } = await import('./send');
		for (const r of recipients) {
			if (calls.keyless.has(r.address) && approved && approved.get(r.address) !== 'cleartext') {
				throw new SendError('encryption_downgrade', r.address);
			}
		}
		return { keyed: [], keyless: [] };
	},
	sendExternalMessage: async (input: Record<string, unknown>) => {
		calls.external.push(input);
		if (calls.failExternal > 0) {
			calls.failExternal--;
			const { SendError } = await import('./send');
			throw new SendError('network', 'offline');
		}
		if (calls.staleExternal > 0) {
			calls.staleExternal--;
			const { SendError } = await import('./send');
			throw new SendError('alias_key_stale', 'stale');
		}
		return { messageId: 'external-1', enqueuedAt: '2026-01-01T00:00:00Z' };
	}
}));

vi.mock('$core/api/accounts', async () => {
	const { ApiCallError } = await import('$core/api/types');
	return {
		lookupAccount: async (email: string) => {
			calls.lookups.push(email);
			if (email.endsWith('@thelemail.test') && !email.includes('+')) return { accountId: `acct:${email}` };
			throw new ApiCallError(404, null, 'no such account');
		}
	};
});

import { DeliveredLeg, dispatchSend, mixedScheduleMessage } from './sendDispatch';
import { SendError } from './send';

function party(address: string) {
	return { display: address, address };
}

const WHEN = '2026-01-02T09:00:00.000Z';

beforeEach(() => {
	calls.internal.length = 0;
	calls.external.length = 0;
	calls.lookups.length = 0;
	calls.staleInternal = 0;
	calls.staleExternal = 0;
	calls.staleAccount = 0;
	calls.failExternal = 0;
	calls.aliasKeyLoads.length = 0;
	calls.accountKeyLoads.length = 0;
	calls.resolved.length = 0;
	calls.keyless.clear();
});

describe('dispatchSend scheduling', () => {
	it('refuses to schedule a mixed internal and external send instead of creating two holds', async () => {
		const err = await dispatchSend({
			to: [party('friend@thelemail.test')],
			cc: [party('outsider@example.test')],
			subject: 'later',
			body: 'hello',
			scheduledAt: WHEN
		}).catch((e) => e);

		expect(err).toBeInstanceOf(SendError);
		expect((err as SendError).code).toBe('schedule_unsupported');
		expect((err as SendError).message).toBe(mixedScheduleMessage());
		expect(calls.internal).toHaveLength(0);
		expect(calls.external).toHaveLength(0);
	});

	it('holds an all-internal send as a single scheduled send', async () => {
		await dispatchSend({
			to: [party('a@thelemail.test'), party('b@thelemail.test')],
			subject: 'later',
			body: 'hello',
			scheduledAt: WHEN
		});

		expect(calls.internal).toHaveLength(1);
		expect(calls.internal[0].input.scheduledAt).toBe(WHEN);
		expect(calls.external).toHaveLength(0);
	});

	it('holds an all-external send as a single scheduled send', async () => {
		await dispatchSend({
			to: [party('one@example.test'), party('two@example.test')],
			subject: 'later',
			body: 'hello',
			scheduledAt: WHEN
		});

		expect(calls.external).toHaveLength(1);
		expect(calls.external[0].scheduledAt).toBe(WHEN);
		expect(calls.internal).toHaveLength(0);
	});

	it('still splits an unscheduled mixed send and links the external leg to the sent copy', async () => {
		await dispatchSend({
			to: [party('friend@thelemail.test'), party('outsider@example.test')],
			subject: 'now',
			body: 'hello'
		});

		expect(calls.internal).toHaveLength(1);
		expect(calls.internal[0].opts.deliverOnly).toEqual(new Set(['friend@thelemail.test']));
		expect(calls.external).toHaveLength(1);
		expect(calls.external[0].sentMessageId).toBe('internal-1');
		expect(calls.external[0].scheduledAt).toBeUndefined();
	});
});

describe('dispatchSend with plus-tagged recipients', () => {
	it('keeps a tagged hosted recipient internal by classifying its base address', async () => {
		await dispatchSend({ to: [party('Tagged+Shop@thelemail.test')], subject: 's', body: 'b' });

		expect(calls.lookups).toEqual(['tagged@thelemail.test']);
		expect(calls.internal).toHaveLength(1);
		expect(calls.external).toHaveLength(0);
		expect((calls.internal[0].input.to as { address: string }[])[0].address).toBe('Tagged+Shop@thelemail.test');
	});

	it('sends a tagged outside address unchanged to the external leg', async () => {
		await dispatchSend({
			to: [party('mixed+x@thelemail.test'), party('someone+list@example.test')],
			subject: 's',
			body: 'b'
		});

		expect(calls.internal).toHaveLength(1);
		expect(calls.internal[0].opts.deliverOnly).toEqual(new Set(['mixed+x@thelemail.test']));
		expect(calls.external).toHaveLength(1);
		expect((calls.external[0].to as { address: string }[]).map((p) => p.address)).toEqual([
			'someone+list@example.test'
		]);
	});
});

describe('dispatchSend with a shared address key that just rotated', () => {
	it('reloads the alias keys and sends again once', async () => {
		calls.staleExternal = 1;
		await dispatchSend({
			to: [party('customer@example.test')],
			subject: 're: order',
			body: 'on its way',
			fromEmail: 'mike@acme.test',
			fromAliasId: 'alias-1'
		});
		expect(calls.aliasKeyLoads).toEqual(['acct-me']);
		expect(calls.external).toHaveLength(2);
	});

	it('gives up after the second refusal', async () => {
		calls.staleInternal = 2;
		const err = await dispatchSend({
			to: [party('friend@thelemail.test')],
			subject: 'hi',
			body: 'hello',
			fromEmail: 'mike@acme.test',
			fromAliasId: 'alias-1'
		}).catch((e) => e);
		expect((err as SendError).code).toBe('alias_key_stale');
		expect(calls.internal).toHaveLength(2);
		expect(calls.aliasKeyLoads).toHaveLength(1);
	});

	it('does not retry a send from a personal address', async () => {
		calls.staleInternal = 1;
		const err = await dispatchSend({
			to: [party('friend@thelemail.test')],
			subject: 'hi',
			body: 'hello'
		}).catch((e) => e);
		expect((err as SendError).code).toBe('alias_key_stale');
		expect(calls.internal).toHaveLength(1);
		expect(calls.aliasKeyLoads).toHaveLength(0);
	});

	it('reloads the account keys and retries once when the own key went stale', async () => {
		calls.staleAccount = 1;
		await dispatchSend({ to: [party('friend@thelemail.test')], subject: 'hi', body: 'hello' });
		expect(calls.accountKeyLoads).toEqual(['acct-me']);
		expect(calls.internal).toHaveLength(2);
	});
});

describe('dispatchSend bound to the approved encryption mode', () => {
	it('refuses a recipient approved as internal that now resolves as external', async () => {
		const err = await dispatchSend(
			{ to: [party('gone@example.test')], subject: 'hi', body: 'hello' },
			{ approved: new Map([['gone@example.test', 'internal']]) }
		).catch((e) => e);

		expect((err as SendError).code).toBe('encryption_downgrade');
		expect(calls.internal).toHaveLength(0);
		expect(calls.external).toHaveLength(0);
	});

	it('refuses before the internal leg of a mixed send goes out', async () => {
		calls.keyless.add('ext@example.test');
		const err = await dispatchSend(
			{
				to: [party('friend@thelemail.test'), party('ext@example.test')],
				subject: 'hi',
				body: 'hello'
			},
			{
				approved: new Map([
					['friend@thelemail.test', 'internal'],
					['ext@example.test', 'encrypted']
				])
			}
		).catch((e) => e);

		expect((err as SendError).code).toBe('encryption_downgrade');
		expect(calls.internal).toHaveLength(0);
		expect(calls.external).toHaveLength(0);
	});

	it('sends a mixed message once external keys resolve as approved', async () => {
		const approved = new Map([
			['friend@thelemail.test', 'internal'],
			['ext@example.test', 'encrypted']
		] as const);
		await dispatchSend(
			{
				to: [party('friend@thelemail.test'), party('ext@example.test')],
				subject: 'hi',
				body: 'hello'
			},
			{ approved }
		);

		expect(calls.resolved).toEqual([{ addresses: ['ext@example.test'], approved }]);
		expect(calls.internal).toHaveLength(1);
		expect(calls.external).toHaveLength(1);
	});

	it('lets an approved internal recipient through when it still resolves as internal', async () => {
		await dispatchSend(
			{ to: [party('friend@thelemail.test')], subject: 'hi', body: 'hello' },
			{ approved: new Map([['friend@thelemail.test', 'internal']]) }
		);
		expect(calls.internal).toHaveLength(1);
	});
});

describe('dispatchSend to a hosted address without an account', () => {
	it('refuses instead of sending it as outside mail', async () => {
		const err = await dispatchSend(
			{
				to: [party('someone@example.test'), party('Nobody@TheLemail.com')],
				subject: 'hi',
				body: 'hello'
			},
			{
				approved: new Map([
					['someone@example.test', 'cleartext'],
					['nobody@thelemail.com', 'cleartext']
				])
			}
		).catch((e) => e);

		expect((err as SendError).code).toBe('recipient_unknown');
		expect(calls.resolved).toHaveLength(0);
		expect(calls.internal).toHaveLength(0);
		expect(calls.external).toHaveLength(0);
	});

	it('refuses a temail.org address with no approval at all', async () => {
		const err = await dispatchSend({ to: [party('nobody@temail.org.')], subject: 'hi', body: 'hello' }).catch(
			(e) => e
		);

		expect((err as SendError).code).toBe('recipient_unknown');
		expect(calls.external).toHaveLength(0);
	});

	it('still treats a lookalike domain as outside mail', async () => {
		await dispatchSend({ to: [party('someone@notthelemail.com')], subject: 'hi', body: 'hello' });

		expect(calls.external).toHaveLength(1);
	});
});

describe('dispatchSend retrying a mixed send', () => {
	const mixed = (body = 'hello', internal = 'friend@thelemail.test') => ({
		to: [party(internal), party('outsider@example.test')],
		subject: 'hi',
		body
	});

	it('sends only the outside half again and links it to the copy already delivered', async () => {
		const delivered = new DeliveredLeg();
		calls.failExternal = 1;
		await expect(dispatchSend(mixed(), { delivered })).rejects.toMatchObject({ code: 'network' });

		await dispatchSend(mixed(), { delivered });

		expect(calls.internal).toHaveLength(1);
		expect(calls.external).toHaveLength(2);
		expect(calls.external[1].sentMessageId).toBe('internal-1');
	});

	it('reuses the delivered half when a rotated alias key retries the outside half', async () => {
		calls.staleExternal = 1;
		await dispatchSend({ ...mixed(), fromEmail: 'mike@acme.test', fromAliasId: 'alias-1' }, { delivered: new DeliveredLeg() });

		expect(calls.internal).toHaveLength(1);
		expect(calls.external).toHaveLength(2);
	});

	it('sends everything again once the content was edited', async () => {
		const delivered = new DeliveredLeg();
		calls.failExternal = 1;
		await dispatchSend(mixed(), { delivered }).catch(() => undefined);

		await dispatchSend(mixed('hello again'), { delivered });

		expect(calls.internal).toHaveLength(2);
		expect(calls.external[1].sentMessageId).toBe('internal-2');
	});

	it('sends everything again once the hosted recipients changed', async () => {
		const delivered = new DeliveredLeg();
		calls.failExternal = 1;
		await dispatchSend(mixed(), { delivered }).catch(() => undefined);

		await dispatchSend(mixed('hello', 'other@thelemail.test'), { delivered });

		expect(calls.internal).toHaveLength(2);
	});

	it('starts fresh after the whole send went through', async () => {
		const delivered = new DeliveredLeg();
		await dispatchSend(mixed(), { delivered });
		await dispatchSend(mixed(), { delivered });

		expect(calls.internal).toHaveLength(2);
	});
});
