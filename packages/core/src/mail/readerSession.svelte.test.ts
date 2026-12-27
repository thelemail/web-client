import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';

const mocks = vi.hoisted(() => ({
	bodies: [] as { id: string; fetched: () => void; done: PromiseWithResolvers<unknown> }[],
	threads: [] as { id: string; done: PromiseWithResolvers<unknown> }[],
	unread: new Set<string>(),
	sizes: new Map<string, number>()
}));

vi.mock('$platform', () => ({ platform: {} }));
vi.mock('$core/stores/auth.svelte', () => ({ auth: { accountId: 'acc-1' } }));
vi.mock('$core/stores/accountSettings.svelte', () => ({
	accountSettings: { markReadDelayMs: 1000, privacy: { stripTrackingParams: true } }
}));
vi.mock('$core/stores/mailbox.svelte', async () => {
	const { SvelteMap } = await import('svelte/reactivity');
	const ticks = new SvelteMap<string, number>();
	return {
		mailbox: {
			ticks,
			threadTick: (id: string) => ticks.get(id) ?? 0,
			threadSize: (id: string) => mocks.sizes.get(id) ?? 0,
			noteThreadSize: vi.fn(),
			findMessage: (id: string) => ({ id, unread: mocks.unread.has(id) })
		}
	};
});
vi.mock('./decrypt', () => ({ DecryptionError: class DecryptionError extends Error {} }));
vi.mock('./attachments', () => ({ initialChips: (list: unknown[]) => list }));
vi.mock('./bodySource', () => ({
	loadMessageBody: (_: string, id: string, opts: { onFetched: () => void }) => {
		const done = Promise.withResolvers<unknown>();
		mocks.bodies.push({ id, fetched: opts.onFetched, done });
		return done.promise;
	}
}));
vi.mock('./hydrateThread', () => ({
	hydrateThread: (id: string) => {
		const done = Promise.withResolvers<unknown>();
		mocks.threads.push({ id, done });
		return done.promise;
	}
}));

import { mailbox } from '$core/stores/mailbox.svelte';
import { DecryptionError } from './decrypt';
import type { Message } from './data';
import { ReaderSession } from './readerSession.svelte';

const ticks = (mailbox as unknown as { ticks: Map<string, number> }).ticks;
const letter = (text = 'hello') => ({ detail: { attachments: [] }, render: { srcDoc: text } });
const settle = () => vi.advanceTimersByTimeAsync(0);
const stops: (() => void)[] = [];
const marked = vi.fn();

function entry(id: string, loaded = false) {
	return { id, me: false, loaded, trust: loaded ? { tier: 'verified' } : undefined };
}

function conversation(ids: string[], load = async (id: string): Promise<unknown> => entry(id, true)) {
	return { entries: ids.map((id) => entry(id)), load: vi.fn(load) };
}

function open(id = 'm1', extra: Partial<Message> = {}) {
	const message = { id, direction: 'received', ...extra } as Message;
	const session = new ReaderSession(id, { message: () => message, onMarkRead: marked });
	const stop = $effect.root(() => {
		$effect(() => session.start());
	});
	flushSync();
	stops.push(stop);
	return { session, stop };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	mocks.bodies.length = 0;
	mocks.threads.length = 0;
	mocks.unread.clear();
	mocks.sizes.clear();
	ticks.clear();
	marked.mockClear();
});

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('opening a message', () => {
	it('never waits visibly when the letter is quick', async () => {
		const { session } = open();
		expect(session.phase).toBe('opening');
		mocks.bodies[0].done.resolve(letter());
		await settle();
		expect(session.phase).toBe('opening');
		session.letterShown();
		expect(session.phase).toBe('ready');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.phase).toBe('ready');
	});

	it('walks through each step when loading is slow', async () => {
		const { session } = open();
		await vi.advanceTimersByTimeAsync(299);
		expect(session.phase).toBe('opening');
		await vi.advanceTimersByTimeAsync(1);
		expect([session.phase, session.step, session.sender]).toEqual(['waiting', 'fetching', 'checking']);
		mocks.bodies[0].fetched();
		expect(session.step).toBe('decrypting');
		mocks.bodies[0].done.resolve(letter());
		await settle();
		expect([session.step, session.sender]).toEqual(['checking', 'checking']);
		mocks.threads[0].done.resolve(conversation(['m1']));
		await settle();
		expect(session.sender).toBe('known');
	});

	it('does not report a sender check for sent mail', () => {
		expect(open('m1', { direction: 'sent' }).session.sender).toBe('none');
	});
});

describe('failures', () => {
	async function failAll(reject: (n: number) => void) {
		for (const [n, pause] of [800, 1600, 0].entries()) {
			reject(n);
			await vi.advanceTimersByTimeAsync(pause);
		}
	}

	it('retries twice before failing, then starts over on request', async () => {
		const { session } = open();
		mocks.bodies[0].done.reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(799);
		expect([mocks.bodies.length, session.phase, session.step]).toEqual([1, 'waiting', 'retrying']);
		await vi.advanceTimersByTimeAsync(1);
		mocks.bodies[1].done.reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(1600);
		mocks.bodies[2].done.reject(new Error('offline'));
		await settle();
		expect([session.phase, session.failure]).toEqual(['failed', 'load']);
		session.retryBody();
		expect([mocks.bodies.length, session.phase, session.failure]).toEqual([4, 'opening', null]);
	});

	it('tells a decryption failure from a loading failure', async () => {
		const { session } = open();
		await failAll((n) => mocks.bodies[n].done.reject(new DecryptionError('locked')));
		expect(session.failure).toBe('decrypt');
	});

	it('blames decryption for any error after the message arrived', async () => {
		const { session } = open();
		await failAll((n) => {
			mocks.bodies[n].fetched();
			mocks.bodies[n].done.reject(new Error('bad data'));
		});
		expect(session.failure).toBe('decrypt');
	});

	it('leaves the sender unchecked when only the check fails', async () => {
		const { session } = open();
		mocks.threads[0].done.reject(new Error('offline'));
		mocks.bodies[0].done.resolve(letter());
		await settle();
		session.letterShown();
		expect([session.phase, session.sender]).toEqual(['ready', 'unchecked']);
	});

	it('checks the sender again together with a body retry', async () => {
		open();
		mocks.threads[0].done.reject(new Error('offline'));
		mocks.bodies[0].done.reject(new Error('offline'));
		await vi.advanceTimersByTimeAsync(800);
		expect(mocks.threads).toHaveLength(2);
	});
});

describe('switching messages', () => {
	it('ignores everything that arrives for a closed message', async () => {
		mocks.unread.add('m0');
		const { session, stop } = open();
		stop();
		mocks.bodies[0].done.resolve(letter('late'));
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		await vi.advanceTimersByTimeAsync(5000);
		expect([session.body, session.thread, session.slow]).toEqual([null, null, false]);
		expect(marked).not.toHaveBeenCalled();
	});

	it('stops retrying a closed message', async () => {
		const { stop } = open();
		mocks.bodies[0].done.reject(new Error('offline'));
		await settle();
		stop();
		await vi.advanceTimersByTimeAsync(5000);
		expect(mocks.bodies).toHaveLength(1);
	});

	it('starts clean when the same message is opened again', async () => {
		const first = open();
		first.stop();
		const second = open();
		mocks.bodies[0].done.resolve(letter('old'));
		await settle();
		expect(second.session.body).toBeNull();
		mocks.bodies[1].done.resolve(letter('new'));
		await settle();
		expect(second.session.body?.render.srcDoc).toBe('new');
	});
});

describe('conversations', () => {
	it('waits for the conversation instead of showing one letter', async () => {
		mocks.sizes.set('m1', 2);
		const { session } = open();
		mocks.bodies[0].done.resolve(letter());
		await vi.advanceTimersByTimeAsync(300);
		expect([session.threadPending, session.phase]).toEqual([true, 'waiting']);
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		await settle();
		expect([session.phase, session.threadCount]).toEqual(['waiting', 2]);
		session.letterShown();
		expect(session.phase).toBe('ready');
	});

	it('stays usable when only the single letter fails', async () => {
		const { session } = open();
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		for (const [n, pause] of [800, 1600, 0].entries()) {
			mocks.bodies[n].done.reject(new Error('offline'));
			await vi.advanceTimersByTimeAsync(pause);
		}
		expect(session.phase).not.toBe('failed');
		session.letterShown();
		expect([session.failure, session.phase]).toEqual(['load', 'ready']);
	});

	it('loads again after an entry failed the first time', async () => {
		const { session } = open();
		const load = vi.fn(async (id: string): Promise<unknown> => (load.mock.calls.length > 3 ? entry(id, true) : null));
		mocks.threads[0].done.resolve({ entries: [entry('m0'), entry('m1')], load });
		await settle();
		const first = load.mock.calls.length;
		session.loadEntry('m1');
		await settle();
		expect(load.mock.calls.length).toBe(first + 1);
		while (session.failedEntries.has('m1')) {
			session.loadEntry('m1');
			await settle();
		}
		expect(session.thread?.entries[1].loaded).toBe(true);
	});

	it('refreshes once new mail settles and keeps the open entries', async () => {
		const { session } = open();
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		await settle();
		session.letterShown();
		ticks.set('m1', 1);
		flushSync();
		ticks.set('m1', 2);
		flushSync();
		await vi.advanceTimersByTimeAsync(250);
		expect(mocks.threads).toHaveLength(2);
		mocks.threads[1].done.reject(new Error('offline'));
		await settle();
		expect([session.phase, session.thread?.entries.length]).toEqual(['ready', 2]);
	});

	it('keeps the newest of two refreshes', async () => {
		const { session } = open();
		session.refresh();
		mocks.threads[1].done.resolve(conversation(['m0', 'm1', 'm2']));
		await settle();
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		await settle();
		expect(session.threadCount).toBe(3);
	});

	it('marks the other unread messages read after the delay', async () => {
		mocks.unread.add('m0').add('m1');
		open();
		mocks.threads[0].done.resolve(conversation(['m0', 'm1']));
		await vi.advanceTimersByTimeAsync(999);
		expect(marked).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(marked.mock.calls).toEqual([['m0']]);
	});
});
