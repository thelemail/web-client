import { dev } from '$app/env';
import { PUBLIC_POLICY_ANCHOR } from '$app/env/public';
import built from '../../../../trust-roots/policy-anchor.json';

export interface AnchorFile {
	domain: string;
	minPolicyVersion: number;
	root: string | null;
}

export const POLICY_ANCHOR = (dev && PUBLIC_POLICY_ANCHOR ? JSON.parse(PUBLIC_POLICY_ANCHOR) : built) as AnchorFile;

export const POLICY_ENABLED = POLICY_ANCHOR.root !== null;
