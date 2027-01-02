// @vitest-environment node
import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';
import raw from '../../interop/vectors/recovery-kit-v2.json?raw';
import { utf8 } from '../productkeys/canonical';
import { b64decode, b64encode, bytesEqual, sha256 } from '../productkeys/encoding';
import { parsePackage, readSources, unwrapAmk } from './format';
import { parseHeadV2 } from '../productkeys/head';
import { assembleKit, checkKit, createKit, lockKeys, newPhrase, newWrapper, openKit, refreshKit } from './kit';
import { decodePhrase, loginSecret, onlineSecret } from './phrase';

interface OpenCase {
	name: string;
	phrase: string;
	package: string;
	derivation?: { amk: string };
	result?: {
		kitId: string;
		accountId: string;
		amkEpoch: number;
		snapshotRevision: number;
		capturedAt: string;
		stateRevision: number;
		historyEvents: number;
		sha256: string;
		keys: { keyId: string; scopeId: string; purpose: string; profileId: string; keyEpoch: number; availability: string; materialSha256: string }[];
	};
	error?: string;
}

interface RefreshCase {
	name: string;
	amk: string;
	previous: string;
	sources: unknown;
	now: string;
	package?: string;
	error?: string;
}

const file = JSON.parse(raw) as {
	phrases: { name: string; phrase: string; entropy?: string; onlineSecret?: string; error?: string }[];
	open: OpenCase[];
	refresh: RefreshCase[];
};

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('recovery kit vectors', () => {
	for (const c of file.phrases) {
		it(`phrase: ${c.name}`, () => {
			if (c.error) {
				expect(() => decodePhrase(c.phrase)).toThrow(expect.objectContaining({ code: c.error }));
				expect(() => onlineSecret(c.phrase)).toThrow(expect.objectContaining({ code: c.error }));
				return;
			}
			expect(b64encode(decodePhrase(c.phrase))).toBe(c.entropy);
			expect(onlineSecret(c.phrase)).toBe(c.onlineSecret);
			expect(loginSecret(c.phrase)).toBe(c.onlineSecret);
		});
	}

	for (const c of file.open) {
		it(`open: ${c.name}`, async () => {
			const run = openKit(utf8(c.package), c.phrase);
			if (c.error) {
				await expect(run).rejects.toMatchObject({ code: c.error });
				return;
			}
			const got = await run;
			const keys = await Promise.all(
				got.keys.map(async ({ material, ...k }) => ({ ...k, materialSha256: b64encode(await sha256(material ?? new Uint8Array())) }))
			);
			expect({
				kitId: got.header.kitId,
				accountId: got.header.accountId,
				amkEpoch: got.header.amkEpoch,
				snapshotRevision: got.manifest.snapshotRevision,
				capturedAt: got.manifest.capturedAt,
				stateRevision: got.head.stateRevision,
				sha256: b64encode(got.sha256),
				keys
			}).toEqual({ ...c.result, historyEvents: undefined });
			if (c.derivation) expect(b64encode(await unwrapAmk(decodePhrase(c.phrase), parsePackage(utf8(c.package)).amkWrapper))).toBe(c.derivation.amk);
		});
	}

	for (const c of file.refresh) {
		it(`refresh: ${c.name}`, async () => {
			const run = refreshKit(b64decode(c.amk), utf8(c.previous), readSources(c.sources), new Date(c.now));
			if (c.error) {
				await expect(run).rejects.toMatchObject({ code: c.error });
				return;
			}
			expect(text((await run).pkg)).toBe(c.package);
		});
	}
});

describe('a kit made here', () => {
	const source = file.refresh.find((c) => c.package)!;
	const amk = b64decode(source.amk);

	it('opens with its words, refreshes under the same wrapped key and exports locked keys', async () => {
		const made = await createKit(amk, 'https://auth.thelemail.test', readSources(source.sources));
		expect(made.phrase.split(' ')).toHaveLength(24);
		const next = await refreshKit(amk, made.pkg, readSources(source.sources));
		expect(parsePackage(next.pkg).amkWrapper).toEqual(parsePackage(made.pkg).amkWrapper);
		const opened = await openKit(next.pkg, made.phrase);
		expect(opened.manifest.snapshotRevision).toBe(2);

		await expect(lockKeys(opened, 'too short')).rejects.toMatchObject({ code: 'passphrase' });
		const passphrase = 'correct horse battery';
		const [exported] = await lockKeys(opened, passphrase);
		const locked = await openpgp.readPrivateKey({ armoredKey: exported.armored });
		expect(locked.isDecrypted()).toBe(false);
		const unlocked = await openpgp.decryptKey({ privateKey: locked, passphrase });
		expect(bytesEqual(unlocked.write(), opened.keys[0].material!)).toBe(true);
	});

	it('is assembled later from a stored wrapper', async () => {
		const sources = readSources(source.sources);
		const { accountId, amkEpoch } = parseHeadV2(sources.headEnvelope.head);
		const kit = { accountId, amkEpoch, origin: 'https://auth.thelemail.test' };
		const phrase = newPhrase();
		const wrapper = await newWrapper(amk, phrase, kit);
		const { pkg } = await assembleKit(amk, wrapper.raw, sources);
		const opened = await openKit(pkg, phrase);
		expect(opened.manifest).toMatchObject({ kitId: wrapper.kitId, snapshotRevision: 1 });
		const behind = await newWrapper(amk, phrase, { ...kit, amkEpoch: amkEpoch + 1 });
		await expect(assembleKit(amk, behind.raw, sources)).rejects.toMatchObject({ code: 'epoch' });
		await expect(assembleKit(new Uint8Array(32), wrapper.raw, sources)).rejects.toBeDefined();
	});

	it('can be made again around the same words', async () => {
		const made = await createKit(amk, 'https://auth.thelemail.test', readSources(source.sources));
		const again = await createKit(amk, 'https://auth.thelemail.test', readSources(source.sources), made.phrase);
		expect(again.phrase).toBe(made.phrase);
		expect(again.contents.manifest.kitId).not.toBe(made.contents.manifest.kitId);
		expect(parsePackage(again.pkg).amkWrapper).not.toEqual(parsePackage(made.pkg).amkWrapper);
		await expect(createKit(amk, 'https://auth.thelemail.test', readSources(source.sources), 'too few words')).rejects.toMatchObject({ code: 'phrase' });
	});

	it('is refused under another master key', async () => {
		const made = await createKit(amk, 'https://auth.thelemail.test', readSources(source.sources));
		await expect(checkKit(made.pkg, new Uint8Array(32))).rejects.toMatchObject({ code: 'signature' });
	});
});
