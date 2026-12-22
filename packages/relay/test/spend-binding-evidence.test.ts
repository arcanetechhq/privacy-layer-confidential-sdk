import { describe, expect, it } from 'vitest';
import { deserializeRelayPackage, serializeRelayPackage } from '../src/index.js';

const EVIDENCE = 'ab'.repeat(48);
const OTHER_EVIDENCE = 'cd'.repeat(48);

function source(spendBindingEvidence?: string) {
  return {
    version: 1,
    poolSelector: 'CPOOL',
    zkConfigNonce: 3n,
    proofBytes: 'ee',
    publicSignals: 'ff',
    applicationIdHints: ['101', '101', '0', '0'],
    ...(spendBindingEvidence === undefined ? {} : { spendBindingEvidence }),
  };
}

describe('relay package spend evidence', () => {
  it('copies spend evidence through serialize and deserialize', () => {
    const wire = serializeRelayPackage(source(EVIDENCE));
    expect(wire.spendBindingEvidence).toBe(EVIDENCE);
    expect(deserializeRelayPackage(wire)?.spendBindingEvidence).toBe(EVIDENCE);
  });

  it('omits spend evidence when the source has none', () => {
    const wire = serializeRelayPackage(source());
    expect(wire).not.toHaveProperty('spendBindingEvidence');
    expect(deserializeRelayPackage(wire)).not.toHaveProperty('spendBindingEvidence');
  });

  it('keeps a retry on the same evidence and changes when the evidence changes', () => {
    const first = serializeRelayPackage(source(EVIDENCE));
    const retry = serializeRelayPackage(source(EVIDENCE));
    const changed = serializeRelayPackage(source(OTHER_EVIDENCE));
    expect(retry).toEqual(first);
    expect(changed.spendBindingEvidence).toBe(OTHER_EVIDENCE);
    expect(changed).not.toEqual(first);
  });
});
