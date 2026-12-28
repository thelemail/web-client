import built from '../../../../trust-roots/policy-anchor.json';

export interface AnchorFile {
	domain: string;
	minPolicyVersion: number;
	root: string | null;
}

const override = import.meta.env.DEV ? import.meta.env.PUBLIC_POLICY_ANCHOR : undefined;

export const POLICY_ANCHOR = (override ? JSON.parse(override) : built) as AnchorFile;

export const POLICY_ENABLED = POLICY_ANCHOR.root !== null;
