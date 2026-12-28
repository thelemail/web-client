import { afterAll, describe, expect, it, vi } from 'vitest';
import type { DecryptArgs } from '$core/keystore/protocol';

vi.mock('$app/env', () => ({ browser: true, dev: true, version: '0.0.0-test' }));

const workers = vi.hoisted(() => ({ keystoreSeen: [] as string[], channels: [] as MessageChannel[] }));

vi.stubGlobal('Worker', class {});

vi.mock('$platform', async () => {
	const { handleDpopProof } = await import('./keys');
	function sharedWorker() {
		const channel = new MessageChannel();
		workers.channels.push(channel);
		channel.port2.onmessage = (ev) => workers.keystoreSeen.push(ev.data.cmd);
		return { port: channel.port1, onerror: null } as unknown as SharedWorker;
	}
	function dedicatedWorker() {
		const channel = new MessageChannel();
		workers.channels.push(channel);
		channel.port2.onmessage = (ev) => {
			const { id, args } = ev.data;
			void handleDpopProof(args).then(
				(value) => channel.port2.postMessage({ id, value }),
				(err: Error) => channel.port2.postMessage({ id, error: err.message })
			);
		};
		const worker = {
			onmessage: null as ((ev: MessageEvent) => void) | null,
			postMessage: (data: unknown) => channel.port1.postMessage(data),
			terminate: () => channel.port1.close()
		};
		channel.port1.onmessage = (ev) => worker.onmessage?.(ev);
		return worker as unknown as Worker;
	}
	return { platform: { spawnKeystore: sharedWorker, spawnDpop: dedicatedWorker } };
});

import { keystore } from '$core/keystore/keystore-client';
import { dpopProof } from './client';

function decode(segment: string): Uint8Array<ArrayBuffer> {
	const std = segment.replaceAll('-', '+').replaceAll('_', '/');
	const bin = atob(std + '='.repeat((4 - (std.length % 4)) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

afterAll(() => {
	for (const c of workers.channels) {
		c.port1.close();
		c.port2.close();
	}
});

describe('proof signing', () => {
	it('answers while the keystore is still busy with a long decrypt', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const busy = keystore.decrypt({ accountId: 'acct-busy' } as DecryptArgs);
		busy.catch(() => undefined);
		await new Promise((r) => setTimeout(r, 0));
		expect(workers.keystoreSeen).toEqual(['decrypt']);

		const settled = vi.fn();
		void busy.then(settled, settled);
		const proof = await dpopProof('acct-busy', 'GET', 'https://api.test/v1/me', 'tok');
		expect(settled).not.toHaveBeenCalled();
		expect(workers.keystoreSeen).toEqual(['decrypt']);

		const [header, claims, signature] = proof!.split('.');
		const jwk = JSON.parse(new TextDecoder().decode(decode(header))).jwk as JsonWebKey;
		const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const ok = await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			key,
			decode(signature),
			new TextEncoder().encode(`${header}.${claims}`)
		);
		expect(ok).toBe(true);
		expect(JSON.parse(new TextDecoder().decode(decode(claims)))).toMatchObject({ htm: 'GET', htu: 'https://api.test/v1/me' });
	});
});
