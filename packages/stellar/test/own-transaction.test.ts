import { StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { matchOwnTransaction } from '../src/client/own-transaction.js';
import type { StellarTransactionDetails } from '../src/rpc/index.js';
import { relayLayoutProfileForNonce } from '../src/transact/relay/layout-profile.js';
import { createTestClient } from './stellar-client.test-helpers.js';

const OWNER = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 1));
const RECIPIENT_BYTES = Buffer.alloc(32, 7);
const RECIPIENT = StrKey.encodeEd25519PublicKey(RECIPIENT_BYTES);
const HASHES = new Map([
  ['101', 'aa'],
  ['102', 'bb'],
]);

const field = (hex: string): string => hex.padStart(64, '0');

function detailsWith(input: {
  nonce: bigint;
  nullifiers?: Record<number, string>;
  withdrawal?: bigint;
}): StellarTransactionDetails {
  const { signalCount, indices } = relayLayoutProfileForNonce(input.nonce);
  const fields = Array.from({ length: signalCount }, () => field(''));
  for (const [place, hash] of Object.entries(input.nullifiers ?? {})) {
    fields[Number(place)] = field(hash);
  }
  if (input.withdrawal) {
    fields[indices.publicWithdrawal] = field(input.withdrawal.toString(16));
    fields[indices.withdrawAddressHi] = field(
      RECIPIENT_BYTES.subarray(0, 16).toString('hex'),
    );
    fields[indices.withdrawAddressLo] = field(
      RECIPIENT_BYTES.subarray(16).toString('hex'),
    );
  }
  return {
    txHash: 'ab'.repeat(32),
    status: 'success',
    owner: OWNER,
    zkConfigNonce: input.nonce.toString(),
    publicSignals: fields.join(''),
  };
}

const match = (details: StellarTransactionDetails) =>
  matchOwnTransaction({
    details,
    commitments: ['100', '101', '102'],
    nullifierHashOf: async (commitment) => HASHES.get(commitment),
  });

describe('matchOwnTransaction', () => {
  it('is exposed on the privacy client entry point', async () => {
    const { client } = await createTestClient();
    expect(typeof client.getOwnTransactionDetails).toBe('function');
  });

  it('recognizes a withdrawal of the wallet with its amount and recipient', async () => {
    const own = await match(
      detailsWith({ nonce: 3n, nullifiers: { 0: 'aa' }, withdrawal: 10_000_000n }),
    );
    expect(own.spentCommitments).toEqual(['101']);
    expect(own.publicWithdrawal).toEqual({ amount: '10000000', recipient: RECIPIENT });
  });

  it('recognizes a private transfer that spent notes in the last inputs of 6x6', async () => {
    const own = await match(
      detailsWith({ nonce: 7n, nullifiers: { 4: 'aa', 5: 'bb' } }),
    );
    expect(own.spentCommitments).toEqual(['101', '102']);
    expect(own).not.toHaveProperty('publicWithdrawal');
  });

  it('does not take a payment of somebody else for its own', async () => {
    const own = await match(detailsWith({ nonce: 3n, nullifiers: { 0: 'cc' } }));
    expect(own.spentCommitments).toEqual([]);
  });

  it('does not look for nullifiers among the outputs', async () => {
    const own = await match(detailsWith({ nonce: 3n, nullifiers: { 2: 'aa' } }));
    expect(own.spentCommitments).toEqual([]);
  });

  it('spends nothing in a transaction that did not call the pool', async () => {
    const nullifierHashOf = vi.fn(async () => 'aa');
    const details = { txHash: 'ab'.repeat(32), status: 'success' as const };
    await expect(
      matchOwnTransaction({ details, commitments: ['101'], nullifierHashOf }),
    ).resolves.toEqual({ ...details, spentCommitments: [] });
    expect(nullifierHashOf).not.toHaveBeenCalled();
  });
});
