import { beforeEach, describe, expect, it } from 'vitest';
import { authorizeAccount, authorizeIntent, clearPendingAuthorize, otherAccountUrl, setAuthorizeAccount, setAuthorizeTarget, takeAuthorizeFragment, takeRecoverTried } from './pending';

const w = window as unknown as { __thelemailAuthorize?: string };

beforeEach(() => {
	sessionStorage.clear();
	delete w.__thelemailAuthorize;
});

describe('what a request asks for', () => {
	it.each(['register', 'recover'])('reads %s', (intent) => {
		expect(authorizeIntent(`#request=a&intent=${intent}`)).toBe(intent);
	});

	it('ignores anything else', () => {
		expect(authorizeIntent('#request=a&intent=delete')).toBeNull();
		expect(authorizeIntent('#request=a')).toBeNull();
		expect(authorizeIntent(null)).toBeNull();
	});
});

describe('opening a request for recovery', () => {
	it('is tried once, then recovery goes on without one', () => {
		expect(takeRecoverTried()).toBe(false);
		expect(takeRecoverTried()).toBe(true);
		expect(takeRecoverTried()).toBe(false);
	});

	it('is open again once a request arrives', () => {
		takeRecoverTried();
		w.__thelemailAuthorize = '#request=a';
		takeAuthorizeFragment();
		expect(takeRecoverTried()).toBe(false);
	});
});

describe('the account signed in for a request', () => {
	it('survives returning to the same request', () => {
		w.__thelemailAuthorize = '#request=a';
		takeAuthorizeFragment();
		setAuthorizeAccount('acct-1');
		expect(takeAuthorizeFragment()).toBe('#request=a');
		expect(authorizeAccount()).toBe('acct-1');
	});

	it('is dropped when a new request arrives', () => {
		setAuthorizeAccount('acct-1');
		w.__thelemailAuthorize = '#request=b';
		takeAuthorizeFragment();
		expect(authorizeAccount()).toBeNull();
	});

	it('is dropped when the request ends', () => {
		setAuthorizeAccount('acct-1');
		clearPendingAuthorize();
		expect(authorizeAccount()).toBeNull();
	});
});

describe('entering another address for a request', () => {
	it('starts again on the origin that asked, without naming an account', () => {
		setAuthorizeTarget('http://app.test', 'nora@thelemail.test');
		expect(otherAccountUrl('ida+work@thelemail.test')).toBe('http://app.test/auth/start#hint=ida%2Bwork%40thelemail.test');
	});

	it('keeps the request for the address it was opened for', () => {
		setAuthorizeTarget('http://app.test', 'nora@thelemail.test');
		expect(otherAccountUrl('Nora@Thelemail.test')).toBeNull();
	});

	it('does nothing when the request named no account', () => {
		expect(otherAccountUrl('ida@thelemail.test')).toBeNull();
	});

	it('forgets the address when a new request arrives', () => {
		setAuthorizeTarget('http://app.test', 'nora@thelemail.test');
		w.__thelemailAuthorize = '#request=b';
		takeAuthorizeFragment();
		expect(otherAccountUrl('ida@thelemail.test')).toBeNull();
	});
});
