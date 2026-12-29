import { core } from '../core.js';
import type { SharedAccountStorage } from '../ports.js';
import type { PoolHistory } from './pool-events.js';

/** What was read from the node, and the place to continue from. */
export type KeptHistory = { history: PoolHistory; cursor: string };

export type HistoryFile = {
  load: () => Promise<KeptHistory | undefined>;
  /** Keeps what the node itself still has, so that a new start knows the same with and without the file. */
  save: (kept: KeptHistory, oldestLedger: number) => Promise<void>;
};

const areEntries = (list: unknown): boolean =>
  Array.isArray(list) &&
  list.every((entry: { ledger?: unknown } | undefined) =>
    Number.isSafeInteger(entry?.ledger),
  );

const isKept = ({ history, cursor }: Partial<KeptHistory>): boolean =>
  /^\d+(-\d+)?$/u.test(String(cursor)) &&
  areEntries(history?.operations) &&
  areEntries(history?.notes) &&
  areEntries(history?.exits);

/**
 * Keeps the published events of the pool between visits. They are the same for everybody, so they are not
 * encrypted. Without the storage everything is read from the node again.
 */
export function createHistoryFile(
  storage: SharedAccountStorage,
  pool: { poolContract: string; networkPassphrase: string },
): HistoryFile {
  const key = `pool-history-2-${pool.poolContract}-${pool.networkPassphrase}`;
  return {
    load: async () => {
      try {
        const kept = core.fromMessage<KeptHistory>((await storage.read(key)) ?? '{}');
        return isKept(kept) ? kept : undefined;
      } catch {
        // A damaged file is read from the node again.
      }
    },
    save: async ({ history, cursor }, oldestLedger) => {
      // Some nodes do not tell it.
      const first = Number(oldestLedger) || 0;
      const isNew = ({ ledger }: { ledger: number }) => ledger >= first;
      const { operations, notes, exits } = history;
      const recent: PoolHistory = {
        operations: operations.filter((entry) => isNew(entry)),
        notes: notes.filter((entry) => isNew(entry)),
        exits: exits.filter((entry) => isNew(entry)),
      };
      try {
        await storage.write(key, core.toMessage({ history: recent, cursor }));
      } catch {
        // The next visit reads it from the node.
      }
    },
  };
}
