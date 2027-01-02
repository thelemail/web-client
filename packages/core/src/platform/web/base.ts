import type { Platform } from '../types';
import { readLocaleCookie, writeLocaleCookie } from '../../i18n/cookie';
import { m } from '$paraglide/messages.js';

const BLOB_URL_LIFETIME_MS = 60_000;

function exposedHeaders(xhr: XMLHttpRequest): Headers {
	const headers = new Headers();
	for (const line of xhr.getAllResponseHeaders().split(/\r?\n/)) {
		const at = line.indexOf(':');
		if (at <= 0) continue;
		try {
			headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
		} catch {
			continue;
		}
	}
	return headers;
}

export const webPlatform: Platform = {
	reportError: undefined,
	interceptFrameLinks: false,
	writeFrameDoc: false,
	session: undefined,
	notifications: undefined,
	billing: 'native',
	locale: {
		saved: () => readLocaleCookie(document.cookie),
		save: (locale) => writeLocaleCookie(locale),
		preferred: async () => navigator.languages ?? [navigator.language]
	},
	mirror: undefined,
	keystoreChannel: undefined,
	transport: undefined,
	openEventSource: undefined,
	blobPut: (url, body, headers, opts) =>
		new Promise<Response>((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			xhr.open('PUT', url, true);
			for (const [name, value] of Object.entries(headers ?? {})) xhr.setRequestHeader(name, value);
			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable && e.total > 0) opts?.onProgress?.(e.loaded / e.total);
			};
			xhr.onload = () =>
				resolve(
					new Response(xhr.status === 204 ? null : xhr.responseText, {
						status: xhr.status,
						headers: exposedHeaders(xhr)
					})
				);
			xhr.onerror = () => reject(new Error(m.platform_upload_network_error()));
			xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
			opts?.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
			xhr.send(body);
		}),
	submissionUpload: (url, body, headers, opts) =>
		new Promise<Response>((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			xhr.open('PUT', url, true);
			xhr.withCredentials = true;
			for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
			xhr.upload.onprogress = (e) => {
				if (e.lengthComputable && e.total > 0) opts?.onProgress?.(e.loaded / e.total);
			};
			xhr.onload = () =>
				resolve(
					new Response(xhr.responseText, {
						status: xhr.status,
						headers: {
							'content-type': xhr.getResponseHeader('content-type') ?? '',
							date: xhr.getResponseHeader('date') ?? ''
						}
					})
				);
			xhr.onerror = () => reject(new Error(m.platform_upload_network_error()));
			xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
			opts?.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
			xhr.send(body);
		}),
	returnOrigin: () => window.location.origin,
	openExternal: (url) => window.location.assign(url),
	openLink: (url) => {
		window.open(url, '_blank', 'noopener,noreferrer');
	},
	saveBlob: async (blob, filename) => {
		const href = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = href;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(href), BLOB_URL_LIFETIME_MS);
	}
};
