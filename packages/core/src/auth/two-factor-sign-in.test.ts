import { beforeEach, describe, expect, it, vi } from 'vitest';
import { m } from '$paraglide/messages.js';

vi.mock('./advance', () => ({ advance: (change: () => void) => change() }));
const login = vi.hoisted(() => ({
	abandonTwoFactorLogin: vi.fn(),
	skipCredentialUpgrade: vi.fn(),
	submitTwoFactorTotp: vi.fn(),
	submitTwoFactorBackupCode: vi.fn(),
	submitTwoFactorWebauthn: vi.fn(),
	upgradeSkippable: (pending: { upgrade?: { required: boolean } }) => pending.upgrade?.required === false,
	TwoFactorRejectedError: class extends Error {},
	TwoFactorExpiredError: class extends Error {}
}));
vi.mock('./perform-login', () => login);

const { TwoFactorSignIn } = await import('./two-factor-sign-in.svelte');
type Pending = Parameters<InstanceType<typeof TwoFactorSignIn>['start']>[0];

const pending = (over: Partial<Pending> = {}): Pending => ({
	pendingToken: 'one',
	methods: ['totp'],
	email: 'nora@thelemail.test',
	rememberMe: false,
	expiresAt: Date.now() + 60_000,
	password: 'secret',
	...over
});
const done = { status: 'complete', result: { accountId: 'acct', slot: 2 } };
const hooks = { complete: vi.fn(), reset: vi.fn(), explain: vi.fn(() => 'explained') };

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	for (const fn of [...Object.values(hooks), ...Object.values(login)]) if (vi.isMockFunction(fn)) fn.mockReset();
	hooks.complete.mockResolvedValue(undefined);
	hooks.explain.mockReturnValue('explained');
});

function started(over?: Partial<Pending>) {
	const flow = new TwoFactorSignIn(hooks);
	flow.start(pending(over));
	return flow;
}

describe('TwoFactorSignIn', () => {
	it('hands over the slot after a good code', async () => {
		login.submitTwoFactorTotp.mockResolvedValue(done);
		await started().totp('123456');
		expect(hooks.complete).toHaveBeenCalledWith(2);
		expect(login.abandonTwoFactorLogin).not.toHaveBeenCalled();
	});

	it('stops after five rejected codes and drops the pending password', async () => {
		login.submitTwoFactorTotp.mockRejectedValue(new login.TwoFactorRejectedError());
		const flow = started();
		for (let i = 0; i < 4; i++) await flow.totp('000000');
		expect(flow.error).toBe(m.auth_login_2fa_rejected());
		expect(hooks.reset).not.toHaveBeenCalled();
		await flow.totp('000000');
		expect(flow.pending).toBeNull();
		expect(login.abandonTwoFactorLogin).toHaveBeenCalledOnce();
		expect(hooks.reset).toHaveBeenCalledWith(m.auth_login_2fa_expired(), false);
	});

	it('does not send a code after the challenge ran out', async () => {
		await started({ expiresAt: Date.now() - 1 }).totp('123456');
		expect(login.submitTwoFactorTotp).not.toHaveBeenCalled();
		expect(hooks.reset).toHaveBeenCalledWith(m.auth_login_2fa_expired(), false);
	});

	it('asks again when the sign-in needs a second confirmation', async () => {
		const next = pending({ pendingToken: 'two' });
		login.submitTwoFactorTotp.mockResolvedValueOnce({ status: 'twoFactorRequired', pending: next }).mockResolvedValueOnce(done);
		const flow = started();
		await flow.totp('123456');
		expect(flow.pending).toEqual(next);
		expect(flow.again).toBe(true);
		expect(flow.busy).toBe(false);
		await flow.totp('654321');
		expect(login.submitTwoFactorTotp).toHaveBeenLastCalledWith(next, '654321');
	});

	it('signs in without the upgrade when that step is declined', async () => {
		login.skipCredentialUpgrade.mockResolvedValue(done);
		await started({ upgrade: { required: false } as Pending['upgrade'] }).cancel();
		expect(hooks.complete).toHaveBeenCalledWith(2);
		expect(hooks.reset).not.toHaveBeenCalled();
	});

	it('abandons instead of finishing when the page is left', async () => {
		await started({ upgrade: { required: false } as Pending['upgrade'] }).cancel(null, true);
		expect(login.skipCredentialUpgrade).not.toHaveBeenCalled();
		expect(login.abandonTwoFactorLogin).toHaveBeenCalledOnce();
		expect(hooks.reset).toHaveBeenCalledWith(null, true);
	});
});
