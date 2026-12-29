import type { rpc } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPoolSince } from '../../src/exit/pool-history.js';
import type { PoolHistory } from '../../src/shared-accounts/stellar/pool-events.js';
import { readTreeLeafCommitments } from '../../src/transact/merkle/read-tree-leaves.js';

let history: PoolHistory;
vi.mock('../../src/shared-accounts/stellar/pool-events.js', () => ({
  createPoolEventReader: () => ({ read: async () => history }),
}));
vi.mock('../../src/transact/merkle/read-tree-leaves.js', () => ({
  readTreeLeafCommitments: vi.fn(),
}));

const FROM = 10;
const receipt = { time: 0, txHash: 'tx' };
const noteOf = (leaf: bigint) => ({
  note: { leaf, ephemeralKey: [1n, 2n] as const, ciphertext: [], tag: 0n },
  receipt,
  ledger: 1,
});
const read = (leaves: string[]) => {
  vi.mocked(readTreeLeafCommitments).mockResolvedValue(leaves);
  return readPoolSince({} as rpc.Server, {
    pool: 'C',
    from: FROM,
    readSize: async () => FROM + leaves.length,
  });
};

describe('what a node tells about the pool', () => {
  beforeEach(() => {
    history = { operations: [], notes: [noteOf(5n), noteOf(7n)], exits: [] };
  });

  it('is whole when every place that is not empty has its event', async () => {
    const { notes, size, isWhole } = await read(['5', '0', '7', '0']);
    expect(notes.map(({ index }) => index)).toEqual([10, 12]);
    expect({ size, isWhole }).toEqual({ size: 14, isWhole: true });
  });

  it('is not whole when the event of one place is forgotten', async () => {
    const { isWhole } = await read(['5', '6', '7', '0']);
    expect(isWhole).toBe(false);
  });

  it('leaves out events from before the copy', async () => {
    const { notes } = await read(['7', '0']);
    expect(notes.map(({ leaf }) => leaf)).toEqual([7n]);
  });
});
