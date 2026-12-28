// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bytesFromBase64 } from '../directory/tlog/bytes';
import type { TlogPolicy } from '../directory/tlog/policy';
import vectors from '../interop/vectors/policy.json';
import { PolicyClient, type FetchFile } from './client';
import { NO_MARKS, PolicyFailure, type Marks, type PolicyLevel } from './state';
import { advanceRecord, type PolicyRecord, type PolicyStore } from './store';
import { decodeAnchor } from './update';

interface Step {
	files: string;
	anchor: string;
	nowUnix: number;
	lost?: boolean;
	reset?: boolean;
	expect: string;
	marks?: Marks;
	levels?: { nowUnix: number; level: PolicyLevel }[];
}

const DAY = 86_400;
const repositories = vectors.files as unknown as Record<string, Record<string, string>>;
const cases = vectors.updates as unknown as { name: string; steps: Step[] }[];

let record: PolicyRecord | null;
let clock: number;

const store: PolicyStore = {
	read: async () => structuredClone(record),
	advance: async (next) => (record = structuredClone(advanceRecord(record, next))),
	reset: async () => {
		record = null;
	},
	exclusive: (fn) => fn()
};

const serve = (name: string): FetchFile => async (path) => {
	const body = repositories[name][path];
	return body === undefined ? null : bytesFromBase64(body);
};

const offline: FetchFile = async () => {
	throw new TypeError('fetch failed');
};

function client(anchorName: string, fetchFile: FetchFile, logFloor = async () => 0): PolicyClient {
	const a = (vectors.anchors as unknown as Record<string, { domain: string; root: string; minPolicyVersion: number; directoryKey: string; log: TlogPolicy }>)[anchorName];
	return new PolicyClient({
		anchor: decodeAnchor(a, a.directoryKey, a.log),
		store,
		fetchFile,
		install: async () => {},
		logFloor,
		now: () => clock * 1000
	});
}

const codeOf = (run: Promise<unknown>) =>
	run.then(
		() => '',
		(e: unknown) => (e instanceof PolicyFailure ? e.code : String(e))
	);

const first = cases[0].steps[0];
const [, latest] = cases[0].steps;

beforeEach(() => {
	record = null;
	clock = first.nowUnix;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('a client restarted before every update', () => {
	for (const c of cases) {
		it(c.name, async () => {
			for (const [i, step] of c.steps.entries()) {
				clock = step.nowUnix;
				if (step.lost && record) record = { ...record, roots: {}, accepted: null };
				const policy = client(step.anchor, serve(step.files));
				if (step.reset) await policy.reset();
				expect(await codeOf(policy.refresh()), `step ${i}`).toBe(step.expect);
				if (step.marks) expect(record?.marks ?? NO_MARKS, `step ${i}`).toEqual(step.marks);
				const restarted = client(step.anchor, offline);
				await restarted.load();
				for (const l of step.levels ?? []) {
					clock = l.nowUnix;
					expect(restarted.level(), `step ${i} at ${l.nowUnix}`).toBe(l.level);
				}
			}
		});
	}
});

describe('held policy', () => {
	it('starts offline from what was verified before', async () => {
		await client('catch-up', serve('catch-up/v1')).refresh();
		const restarted = client('catch-up', offline);
		await restarted.load();
		expect(restarted.level()).toBe('current');
		clock += DAY;
		expect(restarted.level()).toBe('keys_paused');
		clock += 6 * DAY;
		expect(restarted.level()).toBe('sends_paused');
		expect(await codeOf(restarted.refresh())).toBe('policy_unavailable');
		expect(restarted.accepted).not.toBeNull();
	});

	it('takes nothing from a changed document, then fetches it again', async () => {
		await client('catch-up', serve('catch-up/v1')).refresh();
		record!.accepted!.document = new TextEncoder().encode('{}');
		const restarted = client('catch-up', serve('catch-up/v1'));
		await restarted.load();
		expect(restarted.level()).toBe('missing');
		await restarted.refresh();
		expect(restarted.level()).toBe('current');
	});

	it('gets past a stored root that was changed', async () => {
		await client('catch-up', serve('catch-up/v1')).refresh();
		record!.roots['2'] = new TextEncoder().encode('{}');
		clock = latest.nowUnix;
		const restarted = client('catch-up', serve('catch-up/v5'));
		await restarted.refresh();
		expect(restarted.accepted!.state.marks).toEqual(latest.marks);
	});

	it('keeps its own marks when the stored ones are lowered', async () => {
		clock = latest.nowUnix;
		const running = client('catch-up', serve('catch-up/v5'));
		await running.refresh();
		record = null;
		await running.load();
		expect(running.accepted!.state.marks).toEqual(latest.marks);
	});

	it('does not take a server error for a missing root', async () => {
		const policy = client('catch-up', offline);
		expect(await codeOf(policy.refresh())).toBe('policy_unavailable');
		expect(policy.level()).toBe('missing');
	});

	it('reads the time no earlier than the log index', async () => {
		await client('catch-up', serve('catch-up/v1')).refresh();
		const restarted = client('catch-up', offline, async () => first.nowUnix + 8 * DAY);
		await restarted.load();
		expect(restarted.level()).toBe('sends_paused');
	});

	it('waits for the person when the trust domain changed', async () => {
		await client('catch-up', serve('catch-up/v1')).refresh();
		record!.domain = 'another-domain';
		const policy = client('catch-up', serve('catch-up/v1'));
		expect(await codeOf(policy.refresh())).toBe('policy_trust_reset_required');
		expect(policy.resetRequired).toBe(true);
		await policy.reset();
		await policy.refresh();
		expect(policy.level()).toBe('current');
	});
});

describe('a planted record', () => {
	it('does not make a foreign root trusted', async () => {
		const other = cases.find((c) => c.name === 'another root of trust needs an explicit reset')!.steps;
		const foreign = other.find((s) => s.anchor !== other[0].anchor)!;
		clock = foreign.nowUnix;
		await client(foreign.anchor, serve(foreign.files)).reset();
		await client(foreign.anchor, serve(foreign.files)).refresh();
		record!.domain = client(other[0].anchor, offline).domain;
		const policy = client(other[0].anchor, offline);
		await policy.load();
		expect(policy.accepted).toBeNull();
	});
});
