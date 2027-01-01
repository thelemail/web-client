/// <reference path="../parser/ocr-assets.d.ts" />
import { afterEach, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import ocrBundle from 'virtual:parser-ocr-assets';
import type { OpenSearchRootResponse, SearchArtifactRef } from '$core/keystore/protocol';
import { ProductKeysError } from '$core/keystore/productkeys/errors';
import { openArtifact, sealArtifact } from '$core/keystore/searchkeys/artifact';
import { parseQuery } from '../query';
import type { QueryContext } from '../sqlite/compile';
import { SNAPSHOT } from '../sqlite/harness';
import { Coverage, Dimension } from '../sqlite/types';
import { SearchClient, type ClientDeps, type ClientState } from '../runtime/client';
import { directoryFor, type QueryReply } from '../runtime/protocol';
import { defaultPrefs, memoryPrefs, memoryRecords } from '../runtime/records';
import { setOcrAssets } from '../extract/files/ocr';
import { docxFiles, pdf, zip } from '../extract/files/fixtures';
import { FakeSource, localParser, type FakeFile, type FakeMessage } from '../sync/fake';

const FULL: QueryContext = { identities: ['ada@calloway.test'], folders: [], labels: [], attachmentText: true };
const OPTIONS = { sort: 'newest', group: 'message' } as const;
const SLOW_MS = 180_000;
const WAIT_MS = 120_000;
const ACCOUNT = crypto.randomUUID();

const clients: SearchClient[] = [];
const accounts: string[] = [];

interface Browser {
	ops: string[];
	client: SearchClient;
}

function browser(server: FakeSource, vault: Map<string, Uint8Array>, ocr = false): Browser {
	const accountId = crypto.randomUUID();
	accounts.push(accountId);
	const prefs = memoryPrefs();
	if (ocr) void prefs.put({ ...defaultPrefs(accountId), ocr: true });
	const dbKey = crypto.getRandomValues(new Uint8Array(32));
	const ops: string[] = [];
	const enc = new TextEncoder();
	const dec = new TextDecoder();
	const deps: ClientDeps = {
		spawn: () => new Worker(new URL('../runtime/search.worker.ts', import.meta.url), { type: 'module' }),
		broker: () => new SharedWorker(new URL('../runtime/broker.worker.ts', import.meta.url), { type: 'module', name: 'thelemail-search-broker' }).port,
		openRoot: async ({ bundle }, port): Promise<OpenSearchRootResponse> => {
			const generationId = bundle ? dec.decode(bundle) : crypto.randomUUID();
			if (!bundle) vault.set(generationId, crypto.getRandomValues(new Uint8Array(32)));
			const root = vault.get(generationId);
			if (!root) {
				port.close();
				return { ok: false, code: 'invalid' };
			}
			const ctx = (a: SearchArtifactRef) => ({ ...a, kind: a.kind, accountId: ACCOUNT, generationId });
			port.onmessage = async (e) => {
				const { id, cmd, args } = e.data;
				let value: unknown;
				try {
					if (cmd === 'deriveSearchDbKey') value = { ok: true, key: dbKey.slice() };
					else if (cmd === 'sealSearchArtifact') value = { ok: true, artifact: await sealArtifact(root, ctx(args), args.payload) };
					else if (cmd === 'openSearchArtifact') value = { ok: true, payload: await openArtifact(root, ctx(args), args.artifact) };
					else return;
				} catch (error) {
					if (!(error instanceof ProductKeysError)) throw error;
					value = { ok: false, code: error.code === 'too-large' ? 'too_large' : 'invalid' };
				}
				port.postMessage({ type: 'response', id, value });
			};
			return { ok: true, generationId, unlockEpoch: 1, productKeyEpoch: 1, ...(bundle ? {} : { bundle: enc.encode(generationId) }) };
		},
		records: memoryRecords(),
		prefs,
		locks: navigator.locks,
		watch: (report) => {
			report({ visible: true, idle: true, constrained: false });
			return () => {};
		},
		serveBridge: (_accountId, port, hooks) => server.serve(port, ops, hooks),
		parser: () => localParser(),
		cloud: {
			state: async () => server.cloud.state(),
			create: async (_a, body) => server.cloud.create(body),
			enable: async () => server.cloud.enable(),
			disable: async () => server.cloud.disable()
		}
	};
	const client = new SearchClient(accountId, deps);
	clients.push(client);
	return { ops, client };
}

afterEach(async () => {
	for (const client of clients.splice(0)) await client.shutdown();
	const root = await navigator.storage.getDirectory().catch(() => null);
	for (const id of accounts.splice(0)) await root?.removeEntry(directoryFor(id), { recursive: true }).catch(() => {});
});

function until(client: SearchClient, test: (state: ClientState) => boolean, ms = WAIT_MS): Promise<ClientState> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			stop();
			reject(new Error(`timed out in ${JSON.stringify(client.state.status)}`));
		}, ms);
		const stop = client.subscribe((state) => {
			if (!test(state)) return;
			clearTimeout(timer);
			queueMicrotask(() => stop());
			resolve(state);
		});
	});
}

function synced(server: FakeSource) {
	const seq = server.seq;
	return (state: ClientState) => {
		const s = state.status;
		const sync = s?.sync;
		const a = s?.artifacts;
		return (
			state.phase === 'ready' &&
			s?.working === null &&
			s.cloud === 'on' &&
			!!sync &&
			sync.phase === 'live' &&
			(sync.seq ?? -1) >= seq &&
			sync.queue.undescribed === 0 &&
			!sync.queue.bodies[Coverage.pending] &&
			!sync.queue.attachments[Coverage.pending] &&
			!!a &&
			a.state === 'ready' &&
			a.due === 0 &&
			a.listed === 0
		);
	};
}

async function poll(test: () => boolean, ms = WAIT_MS): Promise<void> {
	const end = Date.now() + ms;
	while (!test()) {
		if (Date.now() > end) throw new Error('timed out');
		await new Promise((r) => setTimeout(r, 100));
	}
}

async function started(b: Browser, ctx: TestContext): Promise<void> {
	b.client.start();
	const state = await until(b.client, (s) => s.phase === 'ready' && s.status?.cloud !== null && s.status?.cloud !== undefined);
	if (state.status!.persistence !== 'persistent') {
		expect(state.status!.cloud).toBe('unavailable');
		ctx.skip();
	}
}

async function search(client: SearchClient, input: string): Promise<string[]> {
	const parsed = parseQuery(input, SNAPSHOT);
	if (!parsed.ok) throw new Error(parsed.error.code);
	const reply: QueryReply = await client.query(parsed.query, FULL, OPTIONS);
	if (!reply.ok) throw new Error('query failed');
	const ids: string[] = [];
	for (let p = 0; p < Math.max(1, reply.summary.pages); p++) {
		const page = await client.page(reply.summary.id, p);
		if (page.ok) ids.push(...page.groups.map((g) => g.best.sourceId));
	}
	await client.closeQuery(reply.summary.id);
	return ids.sort();
}

const text = (s: string) => new TextEncoder().encode(s);
const byId = (attachmentId: string) => ({ attachmentId, filename: null, nth: 0 });

function withAttachment(id: string, subject: string, filename: string, type: string, bytes: Uint8Array): FakeMessage {
	const data = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/.{76}/g, '$&\n');
	return {
		id,
		preview: { subject, sender: { display: 'Bram', address: 'bram@calloway.test' }, recipients: [{ display: 'Ada', address: 'ada@calloway.test', kind: 'to' }], snippet: subject },
		mime: `From: Bram <bram@calloway.test>\nTo: Ada <ada@calloway.test>\nSubject: ${subject}\nMessage-ID: <${id}@calloway.test>\nContent-Type: multipart/mixed; boundary="b"\n\n--b\nContent-Type: text/plain; charset=utf-8\n\nAttached.\n--b\nContent-Type: ${type}; name="${filename}"\nContent-Disposition: attachment; filename="${filename}"\nContent-Transfer-Encoding: base64\n\n${data}\n--b--\n`
	};
}

function message(id: string, subject: string, body: string, files?: FakeFile[]): FakeMessage {
	return {
		id,
		preview: { subject, sender: { display: 'Bram', address: 'bram@calloway.test' }, recipients: [{ display: 'Ada', address: 'ada@calloway.test', kind: 'to' }], snippet: subject },
		mime: `From: Bram <bram@calloway.test>\nTo: Ada <ada@calloway.test>\nSubject: ${subject}\nMessage-ID: <${id}@calloway.test>\nContent-Type: text/plain; charset=utf-8\n\n${body}\n`,
		...(files ? { files } : {})
	};
}

async function mailbox(server: FakeSource, n: number): Promise<{ ids: string[]; bundle: string }> {
	const ids: string[] = [];
	for (let i = 0; i < n; i++) {
		const id = crypto.randomUUID();
		ids.push(id);
		server.addMessage(message(id, `Invoice ${i}`, `Ledger entry ${i} for the lighthouse.`));
	}
	const bundle = crypto.randomUUID();
	server.addMessage(
		message(bundle, 'Harbour pack', 'Five files attached.', [
			{ id: 'f1', filename: 'ledger.txt', mime: 'text/plain', bytes: text('Mooring ledger for October') },
			{ id: 'f2', filename: 'terms.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: await zip(docxFiles(['Buoy terms apply'])) },
			{ id: 'f3', filename: 'scan.pdf', mime: 'application/pdf', bytes: pdf(['Signed by Ada']) },
			{ id: 'f4', filename: 'notes.csv', mime: 'text/csv', bytes: text('tide,42') },
			{ id: 'f5', filename: 'photo.jpg', mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }
		])
	);
	return { ids, bundle };
}

const BODY_OPS = new Set(['body', 'bodies', 'attachmentBytes', 'draft', 'draftAttachment']);

const OCR_FIXTURES = Object.fromEntries(
	Object.entries(import.meta.glob('../extract/files/ocr-fixtures/*', { query: '?url', import: 'default', eager: true }) as Record<string, string>).map(([path, url]) => [
		path.split('/').pop()!,
		url
	])
);

async function fixture(name: string): Promise<Uint8Array> {
	return new Uint8Array(await (await fetch(OCR_FIXTURES[name])).arrayBuffer());
}

function coverageIn(client: SearchClient, dimension: Dimension): Partial<Record<Coverage, number>> {
	const out: Partial<Record<Coverage, number>> = {};
	for (const c of client.state.status?.sync?.coverage ?? []) if (c.dimension === dimension) out[c.state] = (out[c.state] ?? 0) + c.count;
	return out;
}

beforeAll(async () => {
	const all = new Uint8Array(await (await fetch(ocrBundle.path)).arrayBuffer());
	setOcrAssets(new Map(ocrBundle.entries.map((e) => [e.id, all.slice(e.offset, e.offset + e.size)])));
}, WAIT_MS);

describe('search artifact sync', () => {
	it('uploads one padded document per message and lets a second browser skip every body', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		const { ids, bundle } = await mailbox(server, 30);
		const a = browser(server, vault);
		await started(a, ctx);
		const first = await until(a.client, synced(server));

		const stored = server.cloud.uploads.filter((u) => u.status === 'stored');
		expect(stored).toHaveLength(31);
		for (const u of server.cloud.uploads) {
			expect(u.length).toBeGreaterThanOrEqual(4096);
			expect(u.length & (u.length - 1)).toBe(0);
		}
		expect(stored.filter((u) => u.sourceId === bundle)).toHaveLength(1);
		expect(server.cloud.artifacts.size).toBe(31);

		const b = browser(server, vault);
		b.client.start();
		const second = await until(b.client, synced(server));
		expect(b.ops.filter((op) => BODY_OPS.has(op))).toEqual([]);
		expect(b.ops).toContain('artifactFetch');
		expect(second.status!.sources).toBe(first.status!.sources);
		expect(second.status!.artifacts!.hydrated).toBe(31);
		expect(second.status!.sync!.queue.bodies).toEqual(first.status!.sync!.queue.bodies);
		expect(second.status!.sync!.queue.attachments).toEqual(first.status!.sync!.queue.attachments);

		for (const q of ['lighthouse', 'attachment:mooring', 'attachment:buoy', 'attachment:tide', '"Signed by Ada"', 'filename:photo']) {
			expect(await search(b.client, q)).toEqual(await search(a.client, q));
		}
		expect(await search(b.client, 'lighthouse')).toEqual([...ids].sort());

		const before = b.ops.length;
		await search(b.client, 'lighthouse');
		await search(b.client, 'attachment:buoy');
		expect(b.ops.length).toBe(before);
		expect(server.cloud.uploads.filter((u) => u.status !== 'stored')).toEqual([]);
	}, SLOW_MS);

	it('rejects a tampered or swapped artifact and extracts that message from mail', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		const { ids } = await mailbox(server, 6);
		const a = browser(server, vault);
		await started(a, ctx);
		await until(a.client, synced(server));
		server.cloud.tamper(ids[0]);
		server.cloud.swap(ids[1], ids[2]);

		const reads = server.bodyReads;
		const b = browser(server, vault);
		b.client.start();
		const done = await until(b.client, synced(server));
		expect(b.ops.filter((op) => op === 'body')).toEqual([]);
		expect(b.ops.filter((op) => op === 'bodies')).toHaveLength(1);
		expect(server.bodyReads - reads).toBe(3);
		expect(done.status!.artifacts!.rejected).toBe(3);
		expect(done.status!.artifacts!.hydrated).toBe(4);
		expect(await search(b.client, 'lighthouse')).toEqual([...ids].sort());
		expect(await search(b.client, 'entry')).toEqual([...ids].sort());
		expect(server.cloud.uploads.filter((u) => u.status === 'stored' && ids.slice(0, 3).includes(u.sourceId))).toHaveLength(6);

		const c = browser(server, vault);
		c.client.start();
		await until(c.client, synced(server));
		expect(c.ops.filter((op) => BODY_OPS.has(op))).toEqual([]);
	}, SLOW_MS);

	it('indexes concurrently in two browsers without duplicates or errors', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		await mailbox(server, 20);
		const a = browser(server, vault);
		const b = browser(server, vault);
		await Promise.all([started(a, ctx), started(b, ctx)]);
		const [da, db] = await Promise.all([until(a.client, synced(server)), until(b.client, synced(server))]);
		expect(server.cloud.generation).not.toBeNull();
		expect(da.status!.sources).toBe(db.status!.sources);
		expect(da.status!.sync!.queue.bodies).toEqual(db.status!.sync!.queue.bodies);
		expect(server.cloud.artifacts.size).toBe(21);
		expect(new Set(server.cloud.uploads.map((u) => u.status))).not.toContain('inaccessible');
		expect(await search(b.client, 'lighthouse')).toEqual(await search(a.client, 'lighthouse'));
	}, SLOW_MS);

	it('removes a message deleted elsewhere and keeps the local index when the synced copy is reset', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		const { ids } = await mailbox(server, 5);
		const a = browser(server, vault);
		await started(a, ctx);
		await until(a.client, synced(server));
		const b = browser(server, vault);
		b.client.start();
		await until(b.client, synced(server));

		server.remove('message', ids[0]);
		expect([...server.cloud.artifacts.values()].some((x) => x.key.sourceId === ids[0])).toBe(false);
		await b.client.tell('sync', null);
		await until(b.client, synced(server));
		expect(await search(b.client, 'lighthouse')).toEqual(ids.slice(1).sort());

		await b.client.resetCloud();
		expect(await search(b.client, 'lighthouse')).toEqual(ids.slice(1).sort());
		await until(b.client, synced(server));
		expect(server.cloud.artifacts.size).toBe(5);
		expect(server.cloud.used.size).toBe(2);
	}, SLOW_MS);
});

describe('shared indexing', () => {
	it('splits the mailbox between three browsers so each message is extracted once', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		const { ids } = await mailbox(server, 120);
		const all = [browser(server, vault), browser(server, vault), browser(server, vault)];
		await Promise.all(all.map((b) => started(b, ctx)));
		const done = await Promise.all(all.map((b) => until(b.client, synced(server), SLOW_MS)));

		const handed = server.cloud.handed.filter((h) => h.kind === 'document');
		expect(new Set(handed.map((h) => h.sourceId)).size).toBe(handed.length);
		expect(server.bodyReads).toBe(121);
		expect(new Set(server.cloud.handed.map((h) => h.claimId)).size).toBeGreaterThan(1);
		for (const d of done.slice(1)) {
			expect(d.status!.sources).toBe(done[0].status!.sources);
			expect(d.status!.sync!.queue.bodies).toEqual(done[0].status!.sync!.queue.bodies);
		}
		for (const b of all) expect(await search(b.client, 'lighthouse')).toEqual([...ids].sort());
	}, SLOW_MS * 2);

	it('hands a closed browser\'s sources to another browser once its claim expires', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		server.cloud.claimTtl = 1_000;
		const { ids } = await mailbox(server, 40);
		const gone = browser(server, vault);
		await started(gone, ctx);
		await poll(() => server.cloud.handed.length > 0);
		const held = new Set(server.cloud.handed.map((h) => h.sourceId));
		await gone.client.shutdown();

		const b = browser(server, vault);
		await started(b, ctx);
		await until(b.client, synced(server), SLOW_MS);
		expect(await search(b.client, 'lighthouse')).toEqual([...ids].sort());
		const later = server.cloud.handed.filter((h) => held.has(h.sourceId));
		expect(new Set(later.map((h) => h.claimId)).size).toBeGreaterThan(1);
		expect(server.cloud.artifacts.size).toBe(41);
	}, SLOW_MS * 2);

	it('indexes new mail at once while offline and uploads it on reconnect', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		const { ids } = await mailbox(server, 5);
		const a = browser(server, vault);
		await started(a, ctx);
		await until(a.client, synced(server));

		server.offline = true;
		const fresh = crypto.randomUUID();
		server.addMessage(message(fresh, 'Storm warning', 'Gale expected at the lighthouse.'));
		await a.client.tell('sync', null);
		await until(a.client, (s) => s.status?.working === null && (s.status?.sync?.seq ?? -1) >= server.seq && !s.status?.sync?.queue.bodies[Coverage.pending]);
		expect(await search(a.client, 'gale')).toEqual([fresh]);
		expect(server.cloud.artifacts.has(server.cloud.slot({ kind: 'document', sourceKind: 'message', sourceId: fresh }))).toBe(false);

		server.offline = false;
		await poll(() => server.cloud.artifacts.has(server.cloud.slot({ kind: 'document', sourceKind: 'message', sourceId: fresh })), SLOW_MS);
		expect(await search(a.client, 'lighthouse')).toEqual([...ids, fresh].sort());
	}, SLOW_MS * 2);

	it('does not keep claiming a message this browser cannot open', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		await mailbox(server, 3);
		const id = crypto.randomUUID();
		const key = crypto.randomUUID();
		server.addMessage({ ...message(id, 'Sealed letter', 'Nothing to read yet.'), key });
		server.locked.add(key);
		const a = browser(server, vault);
		await started(a, ctx);
		const handed = () => server.cloud.handed.filter((h) => h.kind === 'document' && h.sourceId === id).length;
		await poll(() => handed() > 0, SLOW_MS);
		await new Promise((done) => setTimeout(done, 10_000));
		expect(handed()).toBeLessThanOrEqual(3);
	}, SLOW_MS);
});

describe('shared OCR', () => {
	it('reads each scan once and lets a browser without OCR find its text without downloading it', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		await mailbox(server, 3);
		const scan = crypto.randomUUID();
		const photos = crypto.randomUUID();
		server.addMessage(message(scan, 'Scanned letter', 'See attached.', [{ id: 's1', filename: 'scan.pdf', mime: 'application/pdf', bytes: await fixture('scan.pdf') }]));
		server.addMessage(
			message(photos, 'Photos of invoices', 'Pictures attached.', [
				{ id: 'p1', filename: 'eng.png', mime: 'image/png', bytes: await fixture('eng.png') },
				{ id: 'p2', filename: 'rus.webp', mime: 'image/webp', bytes: await fixture('rus.webp') }
			])
		);
		const a = browser(server, vault, true);
		await started(a, ctx);
		await poll(() => [scan, photos].every((id) => server.cloud.claims.get(`ocr:${id}`)?.done), SLOW_MS);
		expect(await search(a.client, 'attachment:Rechnung')).toEqual([scan]);
		expect(await search(a.client, 'attachment:QX4471')).toEqual([photos, scan].sort());
		expect(await search(a.client, 'attachment:Каллоуэй')).toEqual([photos]);
		expect(await search(a.client, 'attachment:"Signed by Ada"')).toHaveLength(1);
		expect(server.cloud.handed.filter((h) => h.kind === 'ocr' && h.sourceId === scan)).toHaveLength(1);
		expect(coverageIn(a.client, Dimension.attachmentText)[Coverage.unsupported]).toBe(1);

		const b = browser(server, vault);
		await started(b, ctx);
		await until(b.client, synced(server), SLOW_MS);
		expect(await search(b.client, 'attachment:Rechnung')).toEqual([scan]);
		expect(await search(b.client, 'attachment:Freight')).toEqual([photos, scan].sort());
		expect(b.ops.filter((op) => BODY_OPS.has(op))).toEqual([]);

		const c = browser(server, vault, true);
		await started(c, ctx);
		await until(c.client, synced(server), SLOW_MS);
		expect(await search(c.client, 'attachment:Каллоуэй')).toEqual([photos]);
		expect(c.ops.filter((op) => BODY_OPS.has(op))).toEqual([]);
		for (const id of [scan, photos]) expect(server.cloud.handed.filter((h) => h.kind === 'ocr' && h.sourceId === id)).toHaveLength(1);
		expect(coverageIn(c.client, Dimension.ocr)[Coverage.complete]).toBe(2);
		expect(coverageIn(c.client, Dimension.attachmentText)[Coverage.unsupported]).toBe(1);
	}, SLOW_MS * 3);

	it('re-reads one scan with fewer languages on request', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		const id = crypto.randomUUID();
		server.addMessage(message(id, 'Delivery note', 'Attached.', [{ id: 'g1', filename: 'note.gif', mime: 'image/gif', bytes: await fixture('deu.gif') }]));
		const inBody = crypto.randomUUID();
		server.addMessage(withAttachment(inBody, 'Delivery note copy', 'note.gif', 'image/gif', await fixture('deu.gif')));
		const a = browser(server, vault, true);
		await started(a, ctx);
		await poll(() => !!server.cloud.claims.get(`ocr:${id}`)?.done, SLOW_MS);
		expect(await a.client.ocrScan(id, byId('g1'))).toEqual({ state: Coverage.complete, langs: null, available: ['eng', 'por', 'rus', 'fra', 'deu'] });
		expect(await a.client.ocrScan(id, byId('missing'))).toBeNull();
		await poll(() => !!server.cloud.claims.get(`ocr:${inBody}`)?.done, SLOW_MS);
		expect(await a.client.ocrScan(inBody, { attachmentId: crypto.randomUUID(), filename: 'note.gif', nth: 0 })).toMatchObject({ state: Coverage.complete });
		expect(await a.client.ocrScan(inBody, { attachmentId: crypto.randomUUID(), filename: 'note.gif', nth: 1 })).toBeNull();
		const uploads = server.cloud.uploads.filter((u) => u.sourceId === id).length;

		expect(await a.client.narrowOcr(id, byId('g1'), 'deu')).toBe(true);
		const end = Date.now() + SLOW_MS;
		while ((await a.client.ocrScan(id, byId('g1')))?.state !== Coverage.complete) {
			if (Date.now() > end) throw new Error('timed out');
			await new Promise((r) => setTimeout(r, 100));
		}
		expect(await a.client.ocrScan(id, byId('g1'))).toMatchObject({ state: Coverage.complete, langs: 'deu' });
		expect(await search(a.client, 'attachment:Rechnung')).toEqual([id, inBody].sort());
		await poll(() => server.cloud.uploads.filter((u) => u.sourceId === id && u.status === 'stored').length > uploads, SLOW_MS);
	}, SLOW_MS * 3);

	it('stops a long scan at the page limit and reads the rest when asked to continue', async (ctx) => {
		const server = new FakeSource();
		const vault = new Map<string, Uint8Array>();
		server.cloud.enable();
		const long = crypto.randomUUID();
		server.addMessage(message(long, 'Ledger scan', 'Sixty pages.', [{ id: 'l1', filename: 'ledger.pdf', mime: 'application/pdf', bytes: await fixture('long-scan.pdf') }]));
		const a = browser(server, vault, true);
		await started(a, ctx);
		await poll(() => !!server.cloud.claims.get(`ocr:${long}`)?.done, SLOW_MS * 2);
		expect(coverageIn(a.client, Dimension.ocr)).toEqual({ [Coverage.partial]: 1 });
		expect(await search(a.client, 'attachment:QX4471')).toEqual([long]);

		await a.client.continueOcr();
		await poll(() => coverageIn(a.client, Dimension.ocr)[Coverage.complete] === 1, SLOW_MS * 2);
		await poll(() => server.cloud.uploads.filter((u) => u.sourceId === long && u.status === 'stored').length === 3, SLOW_MS);
	}, SLOW_MS * 5);
});
