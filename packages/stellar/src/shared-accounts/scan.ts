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

/** Reads operations with the secrets of the teams of this book. */
export const scanOperations = (
  runtime: Runtime,
  book: Book,
  operations: readonly PublishedOperation[],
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

const lastScans = new WeakMap<Book, { of: string; result: sharedAccount.ScanResult }>();

/** The same is asked many times in a row and takes long. These lists only grow, so their lengths tell of every change. */
export function scanBook(runtime: Runtime, book: Book): sharedAccount.ScanResult {
  const { teams, operations, handed, spent, incoming } = book;
  const lists = [teams, operations, handed, spent, incoming, runtime.assets];
  const of = lists.map(({ length }) => length).join(',');
  const last = lastScans.get(book);
  if (last?.of === of) {
    return last.result;
  }
  const result = scanOperations(runtime, book, operations);
  lastScans.set(book, { of, result });
  return result;
}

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
