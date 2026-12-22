import { Buffer } from 'buffer';
import { describe, expect, it } from 'vitest';
import {
  prepareRelayTransactPackage,
  prepareRelayTransactPackageFromPrepared,
  readRelayTransactSupportedProfile,
} from '../src/transact/index.js';
import { relayLayoutProfileForNonce } from '../src/transact/relay/layout-profile.js';

const FIELD_BYTES = 32;
const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const PROOF = 'ee'.repeat(16);
const EVIDENCE = 'ab'.repeat(48);
const OTHER_EVIDENCE = 'cd'.repeat(48);
const ROOT = 99n;
const WITHDRAWAL = 5_000_000n;
const APPLICATION_ID = '101';

const LAYOUTS = [
  { name: '2x2', nonce: 3n, hints: 4, outputs: 2 },
  { name: '6x6', nonce: 7n, hints: 12, outputs: 6 },
] as const;

function fieldFromUnsigned(value: bigint): Buffer {
  return Buffer.from(value.toString(16).padStart(FIELD_BYTES * 2, '0'), 'hex');
}

function publicSignals(nonce: bigint): string {
  const profile = relayLayoutProfileForNonce(nonce);
  const fields = Array.from({ length: profile.signalCount }, () =>
    fieldFromUnsigned(0n),
  );
  fields[profile.indices.stateRoot] = fieldFromUnsigned(ROOT);
  fields[profile.indices.publicWithdrawal] = fieldFromUnsigned(WITHDRAWAL);
  return Buffer.concat(fields).toString('hex');
}

function packageInput(nonce: bigint, hints: number, outputs: number) {
  return {
    poolSelector: POOL,
    zkConfigNonce: nonce,
    proofBytes: `0x${PROOF.toUpperCase()}`,
    publicSignals: publicSignals(nonce),
    ciphertextBytes: '11'.repeat(32),
    outputNoteEphemeralScalars: Array.from({ length: outputs }, (_unused, index) =>
      String(index + 1),
    ),
    applicationIdHints: Array.from({ length: hints }, () => APPLICATION_ID),
  };
}

describe('Relay Transact Package spend evidence', () => {
  it.each(LAYOUTS)(
    'carries encrypted spend evidence unchanged on a $name package',
    ({ nonce, hints, outputs }) => {
      const signals = publicSignals(nonce);
      const prepared = prepareRelayTransactPackage({
        ...packageInput(nonce, hints, outputs),
        publicSignals: signals,
        spendBindingEvidence: `0x${EVIDENCE.toUpperCase()}`,
      });
      expect(prepared.spendBindingEvidence).toBe(EVIDENCE);
      expect(prepared.proofBytes).toBe(PROOF);
      expect(prepared.publicSignals).toBe(signals);
      expect(prepared.publicSignals).not.toContain(EVIDENCE);
      expect(
        readRelayTransactSupportedProfile(prepared).publicLegContext,
      ).toMatchObject({
        stateRoot: fieldFromUnsigned(ROOT).toString('hex'),
        publicDepositAmount: '0',
        publicWithdrawalAmount: String(WITHDRAWAL),
      });
    },
  );

  it('keeps a legitimate retry on the same relay package', () => {
    const input = {
      ...packageInput(3n, 4, 2),
      spendBindingEvidence: EVIDENCE,
    };
    const first = prepareRelayTransactPackage(input);
    const retry = prepareRelayTransactPackage(input);

    expect(retry).toEqual(first);
    expect(retry.spendBindingEvidence).toBe(EVIDENCE);
  });

  it('gives a different supplement a different relay package', () => {
    const shared = packageInput(7n, 12, 6);
    const first = prepareRelayTransactPackage({
      ...shared,
      spendBindingEvidence: EVIDENCE,
    });
    const second = prepareRelayTransactPackage({
      ...shared,
      spendBindingEvidence: OTHER_EVIDENCE,
    });

    expect(second.spendBindingEvidence).toBe(OTHER_EVIDENCE);
    expect(second).not.toEqual(first);
    expect(second.publicSignals).toBe(first.publicSignals);
    expect(second.proofBytes).toBe(first.proofBytes);
  });

  it('omits spend evidence when a prepared operation has none', () => {
    const signals = publicSignals(3n);
    const prepared = prepareRelayTransactPackageFromPrepared({
      prepared: {
        kind: 'withdraw',
        intent: {
          from: 'G-SIGNER',
          to: 'recipient',
          asset: 'USDC',
          amount: 1n,
          disclosure: {
            senderAddress: 'public',
            recipientAddress: 'private',
            assetAddress: 'public',
            amount: 'public',
          },
        },
        consumedRecords: [],
        outputRecords: [],
        submissionPayload: { operationId: 'op-1', signed: false },
        transactArtifacts: {
          proofHex: PROOF,
          publicHex: signals,
          applicationIdsPlaintext: ['101', '101', '0', '0'],
          ciphertextHex: '11'.repeat(32),
          outputNoteEphemeralScalars: ['1', '2'],
        },
      },
      poolSelector: POOL,
      zkConfigNonce: 3n,
    });
    expect(prepared).not.toHaveProperty('spendBindingEvidence');
  });

  it('copies spend evidence from a prepared withdrawal', () => {
    const signals = publicSignals(3n);
    const prepared = prepareRelayTransactPackageFromPrepared({
      prepared: {
        kind: 'withdraw',
        intent: {
          from: 'G-SIGNER',
          to: 'recipient',
          asset: 'USDC',
          amount: 1n,
          disclosure: {
            senderAddress: 'public',
            recipientAddress: 'private',
            assetAddress: 'public',
            amount: 'public',
          },
        },
        consumedRecords: [],
        outputRecords: [],
        submissionPayload: { operationId: 'op-1', signed: false },
        transactArtifacts: {
          proofHex: PROOF,
          publicHex: signals,
          applicationIdsPlaintext: ['101', '101', '0', '0'],
          ciphertextHex: '11'.repeat(32),
          outputNoteEphemeralScalars: ['1', '2'],
          spendBindingEvidence: EVIDENCE,
        },
      },
      poolSelector: POOL,
      zkConfigNonce: 3n,
    });

    expect(prepared.spendBindingEvidence).toBe(EVIDENCE);
  });
});
