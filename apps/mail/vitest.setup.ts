import { vi } from 'vitest';

for (const name of ['PUBLIC_DIRECTORY_SIGNING_PUBLIC_KEY_ARMORED', 'PUBLIC_POLICY_ANCHOR', 'PUBLIC_TLOG_POLICY']) {
	vi.stubEnv(name, undefined);
}

vi.mock('$app/env/public', () => ({
	PUBLIC_API_BASE_URL: 'https://api.test.thelemail.local',
	PUBLIC_SUBMISSION_BASE_URL: 'https://submit.test.thelemail.local',
	PUBLIC_OFFICIAL_SENDER_POLICY: JSON.stringify({
		addresses: ['no-reply@thel.email'],
		keys: ['-----BEGIN PGP PUBLIC KEY BLOCK-----\ntest\n-----END PGP PUBLIC KEY BLOCK-----'],
		fingerprints: ['6f5c52377a17d88b770cb6efbe39880b6d7b050ff4f4b88d401e320f4c268b6a'],
		displayName: 'Thelemail'
	})
}));

vi.mock('$app/env', () => ({
	browser: true,
	dev: true,
	building: false,
	version: 'test'
}));

if (typeof window !== 'undefined' && !window.matchMedia) {
	window.matchMedia = (query: string) =>
		({
			matches: false,
			media: query,
			onchange: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false
		}) as unknown as MediaQueryList;
}

if (typeof Element !== 'undefined' && !Element.prototype.animate) {
	Element.prototype.animate = function () {
		const animation = {
			onfinish: null as (() => void) | null,
			cancel: () => {},
			finish: () => {},
			play: () => {},
			pause: () => {},
			currentTime: 0,
			playState: 'finished'
		};
		queueMicrotask(() => animation.onfinish?.());
		return animation as unknown as Animation;
	};
}
