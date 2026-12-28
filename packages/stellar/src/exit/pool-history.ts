import type { rpc } from '@stellar/stellar-sdk';
import type { PublishedNote, PublishedOperation } from '../shared-accounts/core.js';
import type { PublishedExit } from '../shared-accounts/ports.js';
import { placeHistory } from '../shared-accounts/stellar/place-history.js';
import { createPoolEventReader } from '../shared-accounts/stellar/pool-events.js';
import { readTreeLeafCommitments } from '../transact/merkle/read-tree-leaves.js';

/** What a public node still tells about the pool from one place on. */
export type PoolSince = {
  /** How many places the pool has. */
  size: number;
  operations: readonly PublishedOperation[];
  notes: readonly PublishedNote[];
  exits: readonly PublishedExit[];
  /** The node has the events of all these places. */
  isWhole: boolean;
};

export async function readPoolSince(
  server: rpc.Server,
  input: { pool: string; from: number; readSize: () => Promise<number> },
): Promise<PoolSince> {
  const { pool, from, readSize } = input;
  // Events first: everything they mention is then already in the tree.
  const history = await createPoolEventReader(server, pool).read();
  const size = await readSize();
  const texts = await readTreeLeafCommitments({
    reader: server,
    contractId: pool,
    startIndex: from,
    endIndex: size,
  });
  const leaves = texts.map(BigInt);
  const places = new Map(leaves.map((leaf, place) => [leaf, from + place]));
  const { operations, notes } = placeHistory(history, {
    places,
    leafAt: (at) => leaves[at - from],
  });
  // The pool publishes an event for every place that is not empty.
  const told = new Set(notes.map(({ leaf }) => leaf));
  const isWhole = leaves.every((leaf) => leaf === 0n || told.has(leaf));
  return { size, operations, notes, exits: history.exits, isWhole };
}
