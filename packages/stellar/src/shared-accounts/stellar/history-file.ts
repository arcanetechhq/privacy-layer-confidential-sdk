import { core } from '../core.js';
import type { SharedAccountStorage } from '../ports.js';
import type { PoolHistory } from './pool-events.js';

/** What was read from the node, and the place to continue from. */
export type KeptHistory = { history: PoolHistory; cursor: string };

export type HistoryFile = {
  load: () => Promise<KeptHistory | undefined>;
  save: (kept: KeptHistory) => Promise<void>;
};

const DAY_MS = 86_400_000;
/** Public nodes forget events after a week. What is older is in the accounts already. */
const KEPT_MS = 8 * DAY_MS;

function isKept(value: Partial<KeptHistory>): value is KeptHistory {
  const { history, cursor } = value;
  return (
    typeof cursor === 'string' &&
    Array.isArray(history?.operations) &&
    Array.isArray(history.notes) &&
    Array.isArray(history.exits)
  );
}

/**
 * Keeps the published events of the pool between visits. They are the same for everybody, so they are not
 * encrypted. Without the storage everything is read from the node again.
 */
export function createHistoryFile(
  storage: SharedAccountStorage,
  poolContract: string,
): HistoryFile {
  const key = `pool-history-1-${poolContract}`;
  return {
    load: async () => {
      try {
        const kept = core.fromMessage<Partial<KeptHistory>>(
          (await storage.read(key)) ?? '{}',
        );
        return isKept(kept) ? kept : undefined;
      } catch {
        // A damaged file is read from the node again.
      }
    },
    save: async ({ history, cursor }) => {
      const since = Date.now() - KEPT_MS;
      const isRecent = ({ receipt }: { receipt: { time: number } }) =>
        receipt.time >= since;
      const recent = {
        operations: history.operations.filter((entry) => isRecent(entry)),
        notes: history.notes.filter((entry) => isRecent(entry)),
        exits: history.exits,
      };
      try {
        await storage.write(key, core.toMessage({ history: recent, cursor }));
      } catch {
        // The next visit reads it from the node.
      }
    },
  };
}
