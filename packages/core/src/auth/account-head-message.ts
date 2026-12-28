import { AccountHeadError } from '$core/auth/account-head';
import { cryptoPolicyMessage } from '$core/policy/messages';
import { m } from '$paraglide/messages.js';

export function accountHeadMessage(err: unknown): string | null {
	if (!(err instanceof AccountHeadError)) return cryptoPolicyMessage(err);
	return err.status === 'refused' ? m.account_head_refused_body() : m.account_head_held();
}
