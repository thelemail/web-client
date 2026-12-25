import { SvelteMap } from 'svelte/reactivity';
import { getCryptoState, type CryptoStateResponse } from '$core/api/productKeys';
import { ApiCallError } from '$core/api/types';

export type HeadPublicationStatus = 'waiting' | 'delayed';

const POLL_MS = 1000;
const DELAYED_POLL_MS = 5000;
const MAX_FAILURES = 12;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryable(err: unknown): boolean {
	return !(err instanceof ApiCallError) || err.status === 0 || err.status === 429 || err.status >= 500;
}

class HeadPublication {
	#status = new SvelteMap<string, HeadPublicationStatus>();
	#holds = new Map<string, number>();
	#settling = new Map<string, Promise<CryptoStateResponse>>();

	status(accountId: string): HeadPublicationStatus | null {
		return this.#status.get(accountId) ?? null;
	}

	async during<T>(accountId: string, work: () => Promise<T>): Promise<T> {
		this.#holds.set(accountId, (this.#holds.get(accountId) ?? 0) + 1);
		if (!this.#status.has(accountId)) this.#status.set(accountId, 'waiting');
		try {
			return await work();
		} finally {
			const left = this.#holds.get(accountId)! - 1;
			if (left > 0) {
				this.#holds.set(accountId, left);
			} else {
				this.#holds.delete(accountId);
				this.#status.delete(accountId);
			}
		}
	}

	settled(accountId: string): Promise<CryptoStateResponse> {
		const running = this.#settling.get(accountId);
		if (running) return running;
		const next = this.during(accountId, () => this.#poll(accountId)).finally(() => this.#settling.delete(accountId));
		this.#settling.set(accountId, next);
		return next;
	}

	async #poll(accountId: string): Promise<CryptoStateResponse> {
		let failures = 0;
		for (;;) {
			let wait = DELAYED_POLL_MS;
			try {
				const state = await getCryptoState(accountId);
				if (!state.pendingHead) return state;
				failures = 0;
				this.#status.set(accountId, state.pendingHead.delayed ? 'delayed' : 'waiting');
				if (!state.pendingHead.delayed) wait = POLL_MS;
			} catch (err) {
				if (!retryable(err) || ++failures >= MAX_FAILURES) throw err;
			}
			await sleep(wait);
		}
	}
}

export const headPublication = new HeadPublication();
