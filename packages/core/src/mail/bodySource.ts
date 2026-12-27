import { getMessage } from '$core/api/messages';
import { bytesToB64 } from '$core/keys/encode';
import { platform } from '$platform';
import type { MessageDetail } from '$core/api/types';
import type { MirrorMessage } from '$core/platform/types';
import { decryptBody, unwrapPgpMime } from './decrypt';
import { getCachedRender, putCachedRender, renderBody, type CachedRender } from './render';
import { detailFromMirror } from './mirrorDetail';
import { m } from '$paraglide/messages.js';

export interface LoadedBody extends CachedRender {
	detail: MessageDetail;
}

export interface RenderDetailOptions {
	stripTracking: boolean;
	verificationKeysArmored?: string[];
}

async function keysTag(armored?: string[]): Promise<string> {
	if (!armored?.length) return '0';
	const bytes = new TextEncoder().encode(armored.join('\n'));
	return bytesToB64(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export async function renderDetail(
	accountId: string,
	detail: MessageDetail,
	opts: RenderDetailOptions,
	cachedMime?: string
): Promise<CachedRender> {
	const keys = await keysTag(opts.verificationKeysArmored);
	const key = `${accountId}:${detail.id}|${opts.stripTracking ? 's' : '0'}|${keys}`;
	const cached = getCachedRender(key);
	if (cached) return cached;

	if (cachedMime) {
		const render = await renderBody({ mime: cachedMime, stripTracking: opts.stripTracking });
		const entry: CachedRender = { render, mime: cachedMime };
		putCachedRender(key, entry);
		return entry;
	}

	const outer = await decryptBody(accountId, detail.body, opts.verificationKeysArmored);
	const { plaintext: mime, signature } = await unwrapPgpMime(
		accountId,
		outer,
		opts.verificationKeysArmored
	);
	const render = await renderBody({ mime, stripTracking: opts.stripTracking });
	const entry: CachedRender = { render, signature, mime };
	putCachedRender(key, entry);
	return entry;
}

async function fromMirror(
	accountId: string,
	messageId: string
): Promise<MirrorMessage | null> {
	if (!platform.mirror) return null;
	try {
		return await platform.mirror.message(accountId, messageId);
	} catch {
		return null;
	}
}

export async function loadMessageBody(
	accountId: string,
	messageId: string,
	opts: RenderDetailOptions & { onFetched?: () => void }
): Promise<LoadedBody> {
	const mirrored = await fromMirror(accountId, messageId);
	if (mirrored?.mime) {
		const detail = detailFromMirror(mirrored);
		opts.onFetched?.();
		const { render, signature } = await renderDetail(accountId, detail, opts, mirrored.mime);
		return { detail, render, signature };
	}

	try {
		const detail = await getMessage(messageId);
		opts.onFetched?.();
		const { render, signature } = await renderDetail(accountId, detail, opts);
		return { detail, render, signature };
	} catch (err) {
		if (mirrored) {
			throw new Error(m.mailbox_offline_not_saved());
		}
		throw err;
	}
}
