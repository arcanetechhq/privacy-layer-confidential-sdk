import { core } from '../core.js';
import type { PoolSnapshot } from '../ports.js';
import type { Receipt } from '../receipts.js';
import type { PoolHistory } from './pool-events.js';

type Tree = {
  /** Place of each leaf. */
  places: ReadonlyMap<bigint, number>;
  leafAt: (index: number) => bigint | undefined;
};

/** Events do not tell where in the pool their notes are. The tree does. */
export function placeHistory(
  { operations, notes }: PoolHistory,
  { places, leafAt }: Tree,
): Pick<PoolSnapshot, 'operations' | 'notes' | 'receipts'> {
  const { commitments } = core.SHARED_SIGNAL;
  const placed: { signals: bigint[]; at: number }[] = [];
  const receipts = new Map<number, Receipt>();
  for (const { signals, receipt } of operations) {
    // The first output may be empty and the record never is, so the place is counted from the record.
    const record = places.get(signals[core.SHARED_SIGNAL.record] ?? 0n);
    const at = record === undefined ? -1 : record - 2;
    if (at >= 0 && leafAt(at) === signals[commitments]) {
      placed.push({ signals, at });
      receipts.set(at, receipt);
    }
  }
  return {
    operations: placed.toSorted((a, b) => a.at - b.at),
    notes: notes
      .flatMap(({ note, receipt }) => {
        const index = places.get(note.leaf);
        if (index === undefined) {
          return [];
        }
        receipts.set(index, receipt);
        return [{ ...note, index }];
      })
      .toSorted((a, b) => a.index - b.index),
    receipts,
  };
}
