import { platform } from '$platform';
import type { DpopCommand, DpopReply } from './protocol';

const TIMEOUT_MS = 5_000;

interface Pending {
	resolve: (value: unknown) => void;
	reject: (err: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
const pending = new Map<string, Pending>();

function settle(id: string): Pending | undefined {
	const entry = pending.get(id);
	if (!entry) return undefined;
	pending.delete(id);
	clearTimeout(entry.timer);
	return entry;
}

function reset(reason: string): void {
	worker?.terminate();
	worker = null;
	for (const id of [...pending.keys()]) settle(id)?.reject(new Error(reason));
}

function connect(): Worker {
	if (worker) return worker;
	if (!platform.spawnDpop) throw new Error('dpop: worker unavailable');
	const next = platform.spawnDpop();
	next.onmessage = (ev: MessageEvent<DpopReply | null>) => {
		const data = ev.data;
		if (!data || typeof data.id !== 'string') return;
		const entry = settle(data.id);
		if (!entry) return;
		if (data.error) entry.reject(new Error(data.error));
		else entry.resolve(data.value);
	};
	next.onerror = () => reset('dpop: worker unavailable');
	next.onmessageerror = () => reset('dpop: worker unavailable');
	worker = next;
	return next;
}

export function dpopCall<T>(cmd: DpopCommand, args: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
	let target: Worker;
	try {
		target = connect();
	} catch (err) {
		return Promise.reject(err);
	}
	const id = crypto.randomUUID();
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => settle(id)?.reject(new Error(`dpop: ${cmd} timed out`)), timeoutMs);
		pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
		target.postMessage({ id, cmd, args });
	});
}
