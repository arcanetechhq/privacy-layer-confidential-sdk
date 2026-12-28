import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Runtime } from './book.js';
import { core, type Pair, type PublishedOperation } from './core.js';

const RECORD_NULLIFIER = 2;

function knownAssets(runtime: Runtime, book: Book): Pair[] {
  const assets = new Map(runtime.assets.map((asset) => [asset.join(','), asset]));
  for (const { note } of book.incoming) {
    assets.set(note.asset.join(','), note.asset);
  }
  for (const note of book.handed) {
    assets.set(note.asset.join(','), note.asset);
  }
  return [...assets.values()];
}

export const scanBook = (
  runtime: Runtime,
  book: Book,
  operations = book.operations,
): sharedAccount.ScanResult =>
  core.scan(
    book.account,
    book.teams.map(({ team }) => team),
    operations,
    {
      assets: knownAssets(runtime, book),
      handed: book.handed,
      spent: book.spent,
    },
  );

export const recordNullifier = ({ signals }: PublishedOperation): bigint =>
  signals[RECORD_NULLIFIER] ?? 0n;

/** Which team held the record that each nullifier spends. */
export function recordSpenders(
  { account }: Book,
  { records }: sharedAccount.ScanResult,
): Map<bigint, bigint> {
  const spenders = new Map([[core.recordOf(account), account.genesis.hash]]);
  for (const record of records) {
    spenders.set(core.recordOf(account, record), record.policy.hash);
  }
  return spenders;
}
