import { describe, it, expect } from 'vitest';
import { deriveTrust, type TrustFacts } from './trust';
import type { DirectoryTrust } from './senderVerify';
import { formatFingerprintHex } from '$core/directory/format';

const NOW = Date.UTC(2026, 7, 27, 12, 0, 0);

function directory(overrides: Partial<DirectoryTrust> = {}): DirectoryTrust {
	return {
		ok: true,
		statement: {
			address: 'ada@thelemail.com',
			accountId: 'acc-1',
			keyFingerprint: 'aa'.repeat(32),
			keyAlgorithm: 'openpgp-curve25519-v6',
			version: 3,
			issuedAt: '2026-08-01T00:00:00Z',
			signingKeyFingerprint: 'bb'.repeat(20)
		},
		publicKeyArmored: 'armored',
		firstContact: false,
		sameWorkspace: true,
		verifiedAtMillis: NOW - 30_000,
		tlog: {
			state: 'verified',
			origin: 'thelemail.com/keys',
			treeSize: 1200,
			leafIndex: 42,
			validWitnessCount: 0,
			witnessThreshold: 0
		},
		...overrides
	};
}

function internal(overrides: Partial<TrustFacts> = {}): TrustFacts {
	return {
		channel: 'internal',
		senderAddress: 'ada@thelemail.com',
		e2e: true,
		signature: { state: 'valid', keyFingerprintHex: 'aa'.repeat(32) },
		directory: directory(),
		nowMillis: NOW,
		...overrides
	};
}

function gmail(overrides: Partial<TrustFacts> = {}): TrustFacts {
	return {
		channel: 'inbound_external',
		senderAddress: 'someone@gmail.com',
		e2e: false,
		domainAuth: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
		domainAuthState: 'pass',
		nowMillis: NOW,
		...overrides
	};
}

describe('deriveTrust', () => {
	it('withholds the shield while no witnesses are enrolled', () => {
		const trust = deriveTrust(internal());
		expect(trust.tier).toBe('encrypted');
		expect(trust.headline).toBe('End-to-end encrypted');
		expect(trust.checks.find((c) => c.id === 'witnesses')?.state).toBe('absent');
		expect(trust.checks.find((c) => c.id === 'tlog')?.state).toBe('pass');
		expect(trust.checks.find((c) => c.id === 'signature')?.state).toBe('pass');
		expect(trust.checks.find((c) => c.id === 'witnesses')?.label).toBe(
			'No independent witnesses are watching this log yet'
		);
	});

	it('never pairs a glyph with a negated claim', () => {
		const all = [
			deriveTrust(internal()),
			deriveTrust(gmail()),
			deriveTrust(gmail({ domainAuth: undefined, domainAuthState: undefined })),
			deriveTrust(gmail({ e2e: true, externalKey: { status: 'pinned' } })),
			deriveTrust(internal({ signature: { state: 'invalid' } })),
			deriveTrust(
				internal({
					directory: directory({
						ok: false,
						statement: undefined,
						code: 'version_rolled_back',
						details: { previousVersion: 5, currentVersion: 3 }
					})
				})
			)
		];
		for (const trust of all) {
			for (const check of trust.checks) {
				if (check.state === 'pass') {
					expect(check.label).not.toMatch(/^(No|Not)\b/i);
					expect(check.label).not.toMatch(/\bnot\b/i);
				}
				expect(check.explain.length).toBeGreaterThan(0);
				expect(check.label).not.toContain('—');
				expect(check.explain).not.toContain('—');
			}
		}
	});

	it('does not invent a key change when the address has no key on record', () => {
		const trust = deriveTrust(
			internal({ senderAddress: 'no-reply@thelemail.com', directory: { ...directory(), ok: false, missing: true, statement: undefined }, signature: undefined })
		);
		const row = trust.checks.find((c) => c.id === 'keychange');
		expect(row?.state).toBe('absent');
		expect(row?.label).toBe('No key on record for this address');
		expect(trust.checks.some((c) => c.state === 'fail')).toBe(false);
	});

	it('does not claim end-to-end encryption for a sender it cannot verify', () => {
		const trust = deriveTrust(
			internal({ senderAddress: 'no-reply@thelemail.com', directory: { ...directory(), ok: false, missing: true, statement: undefined }, signature: undefined })
		);
		expect(trust.tier).toBe('none');
		expect(trust.headline).toBe('Encrypted, but the sender is not verified');
		expect(trust.checks.find((c) => c.id === 'e2e')?.label).toBe('Stored encrypted to your key');
	});

	it('treats an unreachable directory as unknown, not as a failure', () => {
		const trust = deriveTrust(internal({ directory: null, signature: undefined }));
		expect(trust.tier).toBe('none');
		expect(trust.checks.some((c) => c.state === 'fail')).toBe(false);
	});

	it('never shows a green tier above a failed check', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({ tlog: { state: 'failed', code: 'tlog_inclusion_invalid', details: {} } })
			})
		);
		expect(trust.checks.some((c) => c.state === 'fail')).toBe(true);
		expect(['verified', 'encrypted', 'authenticated']).not.toContain(trust.tier);
	});

	it('says what happened rather than negating the good case', () => {
		const changed = deriveTrust(
			internal({
				directory: directory({
					ok: false,
					statement: undefined,
					code: 'fingerprint_changed',
					details: { previousVersion: 3, currentVersion: 4 }
				})
			})
		);
		const row = changed.checks.find((c) => c.id === 'keychange');
		expect(row?.state).toBe('fail');
		expect(row?.label).toBe('The key changed since you last saw this sender');

		const steady = deriveTrust(internal()).checks.find((c) => c.id === 'keychange');
		expect(steady?.state).toBe('pass');
		expect(steady?.label).toBe('Same key as the last message from this sender');
	});

	it('attaches evidence to the check it belongs to', () => {
		const trust = deriveTrust(internal());
		const labels = (id: string) =>
			trust.checks.find((c) => c.id === id)?.rows.map((r) => r.label) ?? [];
		expect(labels('signature')).toContain('Signing key');
		expect(labels('binding')).toContain('Sender key');
		expect(labels('tlog')).toContain('Tree size');
		expect(labels('witnesses')).toContain('Required');
	});

	it('awards the shield once the witness threshold is met', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					tlog: {
						state: 'verified',
						origin: 'thelemail.com/keys',
						treeSize: 1200,
						leafIndex: 42,
						validWitnessCount: 2,
						witnessThreshold: 2,
						cosignatureTimestamp: Math.floor(NOW / 1000) - 60
					}
				})
			})
		);
		expect(trust.tier).toBe('verified');
		expect(trust.headline).toBe('Encrypted and verified');
		expect(trust.checks.every((c) => c.state === 'pass')).toBe(true);
		expect(trust.checks.find((c) => c.id === 'witnesses')?.label).toBe(
			'Checkpoint confirmed by 2 of 2 independent witnesses'
		);
		expect(trust.footnote).toBe('Verified on this device · just now');
	});

	it('does not award the shield without a verified signature', () => {
		const trust = deriveTrust(internal({ signature: { state: 'none' } }));
		expect(trust.tier).toBe('encrypted');
		expect(trust.checks.find((c) => c.id === 'signature')?.state).toBe('absent');
		expect(trust.checks.find((c) => c.id === 'binding')?.state).toBe('absent');
	});

	it('flags an invalid signature red', () => {
		const trust = deriveTrust(internal({ signature: { state: 'invalid' } }));
		expect(trust.tier).toBe('failed');
		expect(trust.checks.find((c) => c.id === 'signature')?.state).toBe('fail');
	});

	it('names a missing post-quantum signature instead of a generic mismatch', () => {
		const trust = deriveTrust(internal({ signature: { state: 'invalid', reason: 'pq_signature_missing' } }));
		expect(trust.tier).toBe('failed');
		expect(trust.headline).toBe('This message is missing the sender’s post-quantum signature');
		expect(trust.checks.find((c) => c.id === 'signature')?.label).toBe('Post-quantum signature is missing');
	});

	it('says whether a valid signature covered both keys', () => {
		const dual = deriveTrust(internal({ signature: { state: 'valid', postQuantum: true, keyFingerprintHex: 'ab'.repeat(32) } }));
		const classical = deriveTrust(internal({ signature: { state: 'valid', keyFingerprintHex: 'ab'.repeat(32) } }));
		const kind = (t: typeof dual) => t.checks.find((c) => c.id === 'signature')?.rows.find((r) => r.label === 'Signature kind')?.value;
		expect(kind(dual)).toBe('Classical and post-quantum');
		expect(kind(classical)).toBe('Classical only');
	});

	it('gives ordinary authenticated mail the quiet green check', () => {
		const trust = deriveTrust(gmail());
		expect(trust.tier).toBe('authenticated');
		expect(trust.headline).toBe('Sender domain authenticated');
		expect(trust.footnote).toBe('Protected in transit where supported');
		expect(trust.checks.map((c) => c.state)).toEqual(['pass', 'absent', 'absent', 'absent']);
		expect(trust.checks[0].label).toBe('Sent by a server allowed to speak for gmail.com');
	});

	it('is gray, not yellow, when domain authentication is simply absent', () => {
		const trust = deriveTrust(gmail({ domainAuth: undefined, domainAuthState: undefined }));
		expect(trust.tier).toBe('none');
		expect(trust.checks.every((c) => c.state === 'absent')).toBe(true);
	});

	it('is red when domain authentication fails', () => {
		const trust = deriveTrust(
			gmail({ domainAuth: { spf: 'fail', dmarc: 'fail' }, domainAuthState: 'fail' })
		);
		expect(trust.tier).toBe('failed');
	});

	it('shows a remembered external key as a lock', () => {
		const trust = deriveTrust(
			gmail({
				e2e: true,
				externalKey: { status: 'pinned', fingerprintHex: 'cd'.repeat(20), source: 'wkd' }
			})
		);
		expect(trust.tier).toBe('encrypted');
		expect(trust.footnote).toContain('Key remembered · ');
		expect(trust.checks.find((c) => c.id === 'pinned')?.state).toBe('pass');
	});

	it('asks for confirmation when an external key changes', () => {
		const trust = deriveTrust(
			gmail({ e2e: true, externalKey: { status: 'changed', fingerprintHex: 'ef'.repeat(20) } })
		);
		expect(trust.tier).toBe('attention');
		expect(trust.action).toBe('confirm_key_change');
	});

	it('asks for confirmation on a forward key rotation in the directory', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					ok: false,
					statement: undefined,
					code: 'fingerprint_changed',
					details: {
						previousFingerprint: 'aa'.repeat(32),
						currentFingerprint: 'bc'.repeat(32),
						previousVersion: 3,
						currentVersion: 4,
						previousVerifiedAtMillis: NOW - 3 * 24 * 3600 * 1000
					}
				})
			})
		);
		expect(trust.tier).toBe('attention');
		expect(trust.action).toBe('confirm_key_change');
		expect(trust.footnote).toBe('Last verified 3 days ago');
	});

	it('blocks a rolled back directory version', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					ok: false,
					statement: undefined,
					code: 'version_rolled_back',
					details: { previousVersion: 5, currentVersion: 3 }
				})
			})
		);
		expect(trust.tier).toBe('failed');
		expect(trust.label).toBe('Verification failed');
	});

	it('blocks a rolled back transparency log', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					ok: false,
					statement: undefined,
					code: 'tlog_tree_rolled_back',
					details: { treeSize: 900, previousTreeSize: 1200 }
				})
			})
		);
		expect(trust.tier).toBe('failed');
		expect(trust.headline).toBe('The transparency log went backwards');
	});

	it('keeps a monitor-mode transparency outage gray and non-blocking', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					tlog: {
						state: 'failed',
						code: 'tlog_witness_policy_unmet',
						details: { validWitnessCount: 0, witnessThreshold: 2 }
					}
				})
			})
		);
		expect(trust.tier).toBe('encrypted');
		expect(trust.checks.find((c) => c.id === 'tlog')?.state).toBe('absent');
		const witnesses = trust.checks.find((c) => c.id === 'witnesses');
		expect(witnesses?.state).toBe('absent');
		expect(witnesses?.label).toBe('Witness quorum unavailable: 0 of 2 confirmations');
		expect(witnesses?.explain).toContain('Independent witnesses are enrolled');
		expect(witnesses?.rows).toEqual([
			{ label: 'Confirmed by', value: '0' },
			{ label: 'Required', value: '2' }
		]);
	});

	it('reports a partial witness quorum instead of claiming no witnesses are enrolled', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					tlog: {
						state: 'failed',
						code: 'tlog_witness_policy_unmet',
						details: { validWitnessCount: 1, witnessThreshold: 2 }
					}
				})
			})
		);
		const witnesses = trust.checks.find((c) => c.id === 'witnesses');
		expect(witnesses?.label).toBe('Witness quorum unavailable: 1 of 2 confirmations');
		expect(witnesses?.label).not.toContain('No independent witnesses');
	});

	for (const [code, headline] of [
		['tlog_checkpoint_conflict', 'The transparency log showed this device two different histories'],
		['tlog_consistency_invalid', 'The transparency log rewrote history this device already saw']
	]) {
		it(`blocks ${code} in enforce mode`, () => {
			const trust = deriveTrust(
				internal({
					directory: directory({
						ok: false,
						statement: undefined,
						code,
						details: { treeSize: 90, previousTreeSize: 90 }
					})
				})
			);
			expect(trust.tier).toBe('failed');
			expect(trust.label).toBe('Verification failed');
			expect(trust.headline).toBe(headline);
		});

		it(`blocks ${code} in monitor mode`, () => {
			const trust = deriveTrust(
				internal({
					directory: directory({
						tlog: { state: 'failed', code, details: { treeSize: 90, previousTreeSize: 90 } }
					})
				})
			);
			expect(trust.tier).toBe('failed');
			expect(trust.checks.find((c) => c.id === 'tlog')?.state).toBe('fail');
		});
	}

	it('keeps a missing consistency proof non-blocking in monitor mode', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					tlog: {
						state: 'failed',
						code: 'tlog_consistency_unavailable',
						details: { treeSize: 90, previousTreeSize: 80 }
					}
				})
			})
		);
		expect(trust.tier).toBe('encrypted');
		expect(trust.checks.find((c) => c.id === 'tlog')?.state).toBe('absent');
	});

	it('reports a missing consistency proof as unverifiable in enforce mode', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					ok: false,
					statement: undefined,
					code: 'tlog_consistency_unavailable',
					details: { treeSize: 90, previousTreeSize: 80 }
				})
			})
		);
		expect(trust.tier).toBe('failed');
		expect(trust.label).toBe('Could not verify');
	});

	it('blocks a transparency failure that looks like key substitution', () => {
		const trust = deriveTrust(
			internal({
				directory: directory({
					tlog: { state: 'failed', code: 'tlog_tree_rolled_back', details: { treeSize: 900 } }
				})
			})
		);
		expect(trust.tier).toBe('failed');
		expect(trust.checks.find((c) => c.id === 'tlog')?.state).toBe('fail');
	});

});

describe('delegated signers', () => {
	function delegated(overrides: Partial<TrustFacts> = {}): TrustFacts {
		return gmail({
			senderAddress: 'billing@acme.test',
			delegatedSigner: { label: 'Stripe invoices', address: 'billing@acme.test' },
			...overrides
		});
	}

	it('names the service that signed the message', () => {
		const trust = deriveTrust(delegated());
		expect(trust.tier).toBe('delegated');
		expect(trust.headline).toBe('Signed by Stripe invoices');
		expect(trust.checks.find((c) => c.id === 'delegation')?.state).toBe('pass');
	});

	it('never presents a delegated signature as end-to-end verified', () => {
		const trust = deriveTrust(delegated());
		expect(trust.tier).not.toBe('verified');
		expect(trust.tier).not.toBe('official');
	});

	it('says the service cannot read mail for the address', () => {
		const trust = deriveTrust(delegated());
		const scope = trust.checks.find((c) => c.id === 'delegation-scope');
		expect(scope?.state).toBe('pass');
		expect(scope?.label).toContain('cannot read mail');
	});

	it('still fails when the sending domain fails authentication', () => {
		const trust = deriveTrust(
			delegated({
				domainAuth: { spf: 'fail', dkim: 'fail', dmarc: 'fail' },
				domainAuthState: 'fail'
			})
		);
		expect(trust.tier).toBe('failed');
	});

	it('falls back to domain authentication when no delegation is verified', () => {
		const trust = deriveTrust(delegated({ delegatedSigner: null }));
		expect(trust.tier).toBe('authenticated');
	});
});

describe('signed external mail', () => {
	const FP = 'a70578f8'.repeat(5);

	function proton(overrides: Partial<TrustFacts> = {}): TrustFacts {
		return gmail({
			senderAddress: 'someone@proton.me',
			serverSignature: { status: 'verified', keyFingerprintHex: FP },
			...overrides
		});
	}

	function signatureRow(facts: TrustFacts) {
		return deriveTrust(facts).checks.find((c) => c.id === 'signature');
	}

	it('passes the signature check with the signer fingerprint', () => {
		const trust = deriveTrust(proton());
		expect(trust.tier).toBe('authenticated');
		expect(trust.headline).toBe('Signed by the sender');
		const sig = trust.checks.find((c) => c.id === 'signature');
		expect(sig?.state).toBe('pass');
		expect(sig?.rows).toEqual([{ label: 'Signing key', value: formatFingerprintHex(FP) }]);
	});

	it('keeps encryption and the person unverified', () => {
		const trust = deriveTrust(proton());
		const e2e = trust.checks.find((c) => c.id === 'e2e');
		expect(e2e?.state).toBe('absent');
		expect(e2e?.label).toBe('Not encrypted end to end');
		expect(trust.checks.find((c) => c.id === 'identity')?.state).toBe('absent');
	});

	it('shows a signed message without domain authentication as signed', () => {
		const trust = deriveTrust(proton({ domainAuth: undefined, domainAuthState: undefined }));
		expect(trust.tier).toBe('authenticated');
		expect(trust.checks.find((c) => c.id === 'signature')?.state).toBe('pass');
	});

	it('is red when the signature does not match the content', () => {
		const trust = deriveTrust(
			proton({ serverSignature: { status: 'unverified', keyFingerprintHex: FP } })
		);
		expect(trust.tier).toBe('failed');
		expect(trust.headline).toBe('The signature on this message is not valid');
		expect(trust.checks.find((c) => c.id === 'signature')?.state).toBe('fail');
	});

	it('tells an unknown key apart from an unsigned message', () => {
		const unknown = signatureRow(
			proton({ serverSignature: { status: 'unknown_key', keyFingerprintHex: FP } })
		);
		const unsigned = signatureRow(proton({ serverSignature: { status: 'unsigned' } }));
		expect(unknown?.state).toBe('absent');
		expect(unsigned?.state).toBe('absent');
		expect(unknown?.label).not.toBe(unsigned?.label);
		expect(unknown?.rows).toEqual([{ label: 'Signing key', value: formatFingerprintHex(FP) }]);
		const trust = deriveTrust(proton({ serverSignature: { status: 'unknown_key' } }));
		expect(trust.tier).toBe('authenticated');
	});

	it('tells a weak key apart from a verified signature', () => {
		const weak = signatureRow(proton({ serverSignature: { status: 'weak_key', keyFingerprintHex: FP } }));
		const unknown = signatureRow(proton({ serverSignature: { status: 'unknown_key', keyFingerprintHex: FP } }));
		expect(weak?.state).toBe('absent');
		expect(weak?.label).toBe('Signed with a key that is too weak to trust');
		expect(weak?.label).not.toBe(unknown?.label);
		expect(weak?.rows).toEqual([{ label: 'Signing key', value: formatFingerprintHex(FP) }]);
		const trust = deriveTrust(proton({ serverSignature: { status: 'weak_key', keyFingerprintHex: FP } }));
		expect(trust.tier).toBe('authenticated');
		expect(trust.headline).not.toBe('Signed by the sender');
	});

	it('still fails when the sending domain fails authentication', () => {
		const trust = deriveTrust(
			proton({ domainAuth: { spf: 'fail', dmarc: 'fail' }, domainAuthState: 'fail' })
		);
		expect(trust.tier).toBe('failed');
	});

	it('leaves external encrypted mail on the key-continuity checks', () => {
		const trust = deriveTrust(
			proton({ e2e: true, externalKey: { status: 'pinned', fingerprintHex: FP, source: 'wkd' } })
		);
		expect(trust.tier).toBe('encrypted');
		expect(trust.checks.some((c) => c.id === 'signature')).toBe(false);
	});
});

describe('attested sender', () => {
	it('fails a message whose preview names an address it was not delivered from', () => {
		const trust = deriveTrust(internal({ attestedSender: 'mallory@thelemail.com' }));
		expect(trust.tier).toBe('failed');
		expect(trust.label).toBe('Forged sender');
		expect(trust.address).toBe('mallory@thelemail.com');
		expect(trust.checks.find((c) => c.id === 'sender')?.state).toBe('fail');
	});

	it('outranks an official claim that would otherwise pass', () => {
		const trust = deriveTrust(
			internal({
				senderAddress: 'team@thelemail.com',
				attestedSender: 'mallory@thelemail.com',
				official: { claimed: true, signedByOfficial: true, headerBound: true, channelOk: true }
			})
		);
		expect(trust.tier).toBe('failed');
		expect(trust.label).toBe('Forged sender');
	});

	it('outranks a directory failure', () => {
		const trust = deriveTrust(
			internal({
				attestedSender: 'mallory@thelemail.com',
				directory: directory({ ok: false, code: 'address_mismatch' })
			})
		);
		expect(trust.label).toBe('Forged sender');
	});

	it('adds a passing check without changing the tier when the addresses match', () => {
		const plain = deriveTrust(internal());
		const trust = deriveTrust(internal({ attestedSender: 'Ada@thelemail.com' }));
		expect(trust.tier).toBe(plain.tier);
		expect(trust.headline).toBe(plain.headline);
		expect(trust.checks.find((c) => c.id === 'sender')?.state).toBe('pass');
		expect(plain.checks.find((c) => c.id === 'sender')).toBeUndefined();
	});
});
