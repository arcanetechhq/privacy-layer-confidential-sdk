import { expect, it, vi } from 'vitest';
import { pinnedInputWithdraws } from '../../src/stellar/step-transactions/prepare/slots.js';
import type { SlotContext } from '../../src/stellar/step-transactions/prepare/slots.js';
import type { BoundStellarNotes } from '../../src/stellar/notes/index.js';

vi.mock('@arcanetech/stellar-privacy-pool-zk-sdk', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@arcanetech/stellar-privacy-pool-zk-sdk')>();
  return {
    ...actual,
    withdrawObjectFromMerkleWitness: () => ({
      value: '100',
      nullifier: '1',
    }),
  };
});

it('rebuilds a pinned withdraw witness at the pool Merkle depth', () => {
  const buildWithdrawMerkleWitness = vi.fn(() => ({
    stateRoot: '99',
    siblings: [],
  }));
  const context = {
    sdk: { buildWithdrawMerkleWitness },
    layout: { nOuts: 6 },
    notes: {
      asset: ['1', '2'],
      applicationId: '1178142861764389',
      serviceScalar: '3',
    },
  } as unknown as SlotContext;
  const planNotes = {
    openPinned: () => ({
      commitment: '11',
      nullifierHash: '22',
      nullifier: '33',
      secret: '44',
      ephemeralScalar: '55',
      ownerScalar: '66',
      ownerPub: ['7', '8'],
      ownerPubHex: { x: '07', y: '08' },
      accumulator: '0',
    }),
  } as unknown as BoundStellarNotes;

  pinnedInputWithdraws(context, planNotes, {
    inputs: [
      {
        plaintext: { amount: 100n, accumulator: '0' },
        commitment: '11',
        nullifierHash: '22',
      },
    ],
    outputCount: 1,
    leaves: ['11', '12'],
    root: '99',
    depth: 31,
  });

  expect(buildWithdrawMerkleWitness).toHaveBeenCalledWith(
    expect.objectContaining({ commitment: '11' }),
    { commitments: ['11', '12'], depth: 31 },
  );
});
