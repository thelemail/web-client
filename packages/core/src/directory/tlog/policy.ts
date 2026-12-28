import { PUBLIC_TLOG_POLICY } from '$app/env/public';
import { bytesFromBase64 } from './bytes';
import { parseWitnessPolicy } from './cosignature';
import type { LogEpoch } from './epochs';
import { parseVerifierKey } from './note';

export type TlogMode = 'monitor' | 'enforce';

export const SYNC_EVERY_MS = 5 * 60_000;

export interface WitnessSet {
	witnessVerifierKeys: string[] | null;
	witnessThreshold: number;
}

export interface LostEntry {
	index: number;
	recordHash: string;
}

export interface TlogPolicy extends WitnessSet {
	origin: string;
	logVerifierKey: string;
	vrfPublicKey: string;
	maxCosignatureAgeSeconds: number;
	joint?: WitnessSet[];
	lost?: LostEntry[];
	epochs?: LogEpoch[];
}

export interface TlogRuntimePolicy extends TlogPolicy {
	mode: TlogMode;
}

function loadWitnessSet(p: Record<string, unknown>): WitnessSet {
	let witnessVerifierKeys: string[] | null = null;
	if (p.witnessVerifierKeys != null) {
		if (!Array.isArray(p.witnessVerifierKeys) || p.witnessVerifierKeys.some((k) => typeof k !== 'string')) {
			throw new Error('PUBLIC_TLOG_POLICY: witnessVerifierKeys must be an array of strings');
		}
		witnessVerifierKeys = p.witnessVerifierKeys;
	}
	const { witnessThreshold } = p;
	if (typeof witnessThreshold !== 'number' || !Number.isInteger(witnessThreshold) || witnessThreshold < 0) {
		throw new Error('PUBLIC_TLOG_POLICY: witnessThreshold must be a non-negative integer');
	}
	try {
		parseWitnessPolicy(witnessVerifierKeys, witnessThreshold);
	} catch (e) {
		throw new Error(`PUBLIC_TLOG_POLICY: ${e instanceof Error ? e.message : 'invalid witness policy'}`);
	}
	return { witnessVerifierKeys, witnessThreshold };
}

function loadLostEntry(entry: unknown): LostEntry {
	const { index, recordHash } = (entry ?? {}) as Record<string, unknown>;
	if (
		typeof index !== 'number' ||
		!Number.isSafeInteger(index) ||
		index < 0 ||
		typeof recordHash !== 'string' ||
		bytesFromBase64(recordHash).length !== 32
	) {
		throw new Error('PUBLIC_TLOG_POLICY: a lost entry needs an index and a record hash');
	}
	return { index, recordHash };
}

function loadPolicy(): TlogRuntimePolicy | null {
	const raw = PUBLIC_TLOG_POLICY;
	if (!raw) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new Error('PUBLIC_TLOG_POLICY is not valid JSON');
	}
	if (typeof parsed !== 'object' || parsed === null) {
		throw new Error('PUBLIC_TLOG_POLICY must be a JSON object');
	}
	const p = parsed as Record<string, unknown>;
	if (typeof p.origin !== 'string' || p.origin.length === 0) {
		throw new Error('PUBLIC_TLOG_POLICY: origin must be a non-empty string');
	}
	if (typeof p.logVerifierKey !== 'string') {
		throw new Error('PUBLIC_TLOG_POLICY: logVerifierKey must be a string');
	}
	parseVerifierKey(p.logVerifierKey);
	if (typeof p.vrfPublicKey !== 'string' || bytesFromBase64(p.vrfPublicKey).length !== 32) {
		throw new Error('PUBLIC_TLOG_POLICY: vrfPublicKey must be base64 of 32 bytes');
	}
	const current = loadWitnessSet(p);
	if (p.joint != null && !Array.isArray(p.joint)) throw new Error('PUBLIC_TLOG_POLICY: joint must be an array');
	const joint = ((p.joint ?? []) as Record<string, unknown>[]).map(loadWitnessSet);
	if (joint.some((set) => set.witnessThreshold > current.witnessThreshold)) {
		throw new Error('PUBLIC_TLOG_POLICY: witnessThreshold is below the one it replaces');
	}
	if (p.lost != null && !Array.isArray(p.lost)) throw new Error('PUBLIC_TLOG_POLICY: lost must be an array');
	const lost = ((p.lost ?? []) as unknown[]).map(loadLostEntry);
	if (
		typeof p.maxCosignatureAgeSeconds !== 'number' ||
		!Number.isFinite(p.maxCosignatureAgeSeconds) ||
		p.maxCosignatureAgeSeconds <= 0
	) {
		throw new Error('PUBLIC_TLOG_POLICY: maxCosignatureAgeSeconds must be a positive number');
	}
	if (p.mode !== 'monitor' && p.mode !== 'enforce') {
		throw new Error('PUBLIC_TLOG_POLICY: mode must be "monitor" or "enforce"');
	}
	return {
		origin: p.origin,
		logVerifierKey: p.logVerifierKey,
		vrfPublicKey: p.vrfPublicKey,
		...current,
		maxCosignatureAgeSeconds: p.maxCosignatureAgeSeconds,
		mode: p.mode,
		...(joint.length > 0 ? { joint } : {}),
		...(lost.length > 0 ? { lost } : {})
	};
}

export const TLOG_POLICY: TlogRuntimePolicy | null = loadPolicy();
