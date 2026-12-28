import { POLICY_ENABLED } from './anchor';
import { keyChangeCommands, ownKeyCommands, sendCommands } from '../keystore/protocol';
import { denyNewWrites, liftRestrictions } from '../keystore/restrictions';
import type { PolicyClient } from './client';
import { keyChangesAllowed, REFRESH_EVERY_MS, sendsAllowed, type PolicyLevel } from './state';

const CHANNEL = 'thelemail-crypto-policy';
const RETRY_AFTER_MS = 30_000;

export type PolicyStatus = PolicyLevel | 'off' | 'reset_required';

if (POLICY_ENABLED) denyNewWrites();

let client: Promise<PolicyClient> | null = null;
let failedAt = -Infinity;
const listeners = new Set<() => void>();
const channel = POLICY_ENABLED && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;

const changed = () => listeners.forEach((listener) => listener());

async function open(): Promise<PolicyClient> {
	const { createPolicyClient } = await import('./setup');
	const created = createPolicyClient();
	await created.load();
	if (!created.accepted) liftRestrictions();
	channel?.addEventListener('message', () => void created.load().then(changed));
	return created;
}

function policyClient(): Promise<PolicyClient> {
	client ??= open().catch((e: unknown) => {
		client = null;
		throw e;
	});
	return client;
}

function statusOf(held: PolicyClient): PolicyStatus {
	return held.resetRequired ? 'reset_required' : held.level();
}

export async function policyStatus(): Promise<PolicyStatus> {
	return POLICY_ENABLED ? statusOf(await policyClient()) : 'off';
}

async function refresh(held: PolicyClient): Promise<void> {
	try {
		await held.refresh();
		failedAt = -Infinity;
		channel?.postMessage('changed');
	} catch (e) {
		failedAt = Date.now();
		console.warn('crypto policy refresh failed', e);
	}
	changed();
}

export async function refreshPolicy(maxAgeMs = REFRESH_EVERY_MS): Promise<PolicyStatus> {
	if (!POLICY_ENABLED) return 'off';
	const held = await policyClient();
	if (!held.checkedWithin(maxAgeMs)) await refresh(held);
	return statusOf(held);
}

async function requireLevel(allowed: (level: PolicyLevel) => boolean, code: string): Promise<void> {
	if (!POLICY_ENABLED) return;
	const held = await policyClient();
	if (held.level() !== 'current' && (!allowed(held.level()) || Date.now() - failedAt >= RETRY_AFTER_MS)) await refresh(held);
	else if (!held.checkedWithin(REFRESH_EVERY_MS) && Date.now() - failedAt >= RETRY_AFTER_MS) void refresh(held);
	if (held.resetRequired) throw new PolicyPausedError(TRUST_RESET);
	if (!allowed(held.level())) throw new PolicyPausedError(code);
}

async function applyHeldPolicy(): Promise<void> {
	if (!POLICY_ENABLED) return;
	const held = await policyClient();
	if (held.resetRequired || held.level() === 'current' || Date.now() - failedAt < RETRY_AFTER_MS) return;
	if (held.level() === 'missing') await refresh(held);
	else void refresh(held);
}

export class PolicyPausedError extends Error {
	constructor(readonly code: string) {
		super(code);
		this.name = 'PolicyPausedError';
	}
}

export const SENDING_PAUSED = 'crypto_sending_paused';
export const KEY_CHANGES_PAUSED = 'crypto_key_changes_paused';
export const TRUST_RESET = 'crypto_trust_reset_required';

export const requireSending = () => requireLevel(sendsAllowed, SENDING_PAUSED);

export const requireKeyChanges = () => requireLevel(keyChangesAllowed, KEY_CHANGES_PAUSED);

export const needsPolicy = (cmd: string) => POLICY_ENABLED && (sendCommands.has(cmd) || keyChangeCommands.has(cmd));

export async function requirePolicy(cmd: string): Promise<void> {
	if (sendCommands.has(cmd)) await requireSending();
	else if (keyChangeCommands.has(cmd)) await requireKeyChanges();
	else if (ownKeyCommands.has(cmd)) await applyHeldPolicy();
}

export async function acceptNewTrustRoot(): Promise<PolicyStatus> {
	const held = await policyClient();
	await held.reset();
	await refresh(held);
	return statusOf(held);
}

export function onPolicyChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
