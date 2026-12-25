/// <reference lib="webworker" />

import type { DpopAdoptArgs, DpopForgetArgs, DpopProofArgs, DpopReply, DpopRequest } from './protocol';
import { forgetDpopKey, handleDpopAdopt, handleDpopProof } from './keys';

declare const self: DedicatedWorkerGlobalScope;

function run(msg: DpopRequest): Promise<unknown> {
	switch (msg.cmd) {
		case 'proof':
			return handleDpopProof(msg.args as DpopProofArgs);
		case 'adopt':
			return handleDpopAdopt(msg.args as DpopAdoptArgs);
		case 'forget':
			return forgetDpopKey(msg.args as DpopForgetArgs);
		default:
			return Promise.reject(new Error(`dpop: unknown command ${String(msg.cmd)}`));
	}
}

async function dispatch(msg: DpopRequest): Promise<void> {
	if (!msg || typeof msg.id !== 'string') return;
	let reply: DpopReply;
	try {
		reply = { id: msg.id, value: await run(msg) };
	} catch (err) {
		reply = { id: msg.id, error: err instanceof Error ? err.message : String(err) };
	}
	self.postMessage(reply);
}

self.onmessage = (ev: MessageEvent<DpopRequest>) => {
	void dispatch(ev.data);
};
