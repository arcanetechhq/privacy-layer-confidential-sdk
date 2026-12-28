import type { Book, Runtime } from './book.js';
import { post } from './channels.js';
import { itemsOf } from './intake.js';
import { core, type PlacedNote } from './core.js';
import { SharedAccountError } from './errors.js';
import { accountAddress } from './members.js';
import type { PoolSnapshot } from './ports.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import type { AccountState } from './state.js';

const NOTES_IN = 2;

const spentByOperations = ({ operations }: Book): Set<bigint> =>
  new Set(operations.flatMap(({ signals }) => signals.slice(0, NOTES_IN)));

/**
 * The first withdrawal without the services closes the account for good: it shows the secrets of
 * the account to everybody. What is left, and what still arrives, leaves the same way.
 */
export const isClosed = ({ exits }: Book): boolean => exits.length > 0;

export const closedError = (): SharedAccountError =>
  new SharedAccountError(
    'account_closed',
    'Money left this account without the services, so it is closed. Withdraw the rest the same way.',
  );

export function requireNotClosed(book: Book): void {
  if (isClosed(book)) {
    throw closedError();
  }
}

/** Notes that no known operation has spent. */
const notSpentByOperations = (runtime: Runtime, book: Book): PlacedNote[] => [
  ...scanBook(runtime, { ...book, spent: [] }).change,
  ...book.incoming.map(({ note }) => note),
];

/**
 * An operation of the account always uses up the record of the team too. So a note that is gone
 * while no operation is missing has left by the open exit. Before the last operation whose record
 * this person cannot recognise, for example before they joined, one may be missing.
 */
function exitsBetweenOperations(runtime: Runtime, book: Book): bigint[] {
  const spenders = recordSpenders(book, scanBook(runtime, book));
  const gap = book.operations.findLast(
    (operation) => !spenders.has(recordNullifier(operation)),
  );
  const spent = new Set(book.spent);
  return notSpentByOperations(runtime, book)
    .filter(({ index }) => gap === undefined || index >= gap.at)
    .map((note) => core.noteNullifier(book.account, note))
    .filter((nullifier) => spent.has(nullifier));
}

/** Another member may remember a withdrawal that this device can no longer read. The pool confirms it. */
function toldExits(runtime: Runtime, book: Book): bigint[] {
  const told = new Set(
    book.items.flatMap(({ message }) =>
      message.kind === 'closed' ? [message.nullifier] : [],
    ),
  );
  if (told.size === 0) {
    return [];
  }
  const spent = new Set(book.spent);
  return notSpentByOperations(runtime, book)
    .map((note) => core.noteNullifier(book.account, note))
    .filter((nullifier) => told.has(nullifier) && spent.has(nullifier));
}

export async function takeExits(
  runtime: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
  isComplete: boolean,
): Promise<void> {
  const address = await accountAddress(book.account);
  const seen = snapshot.exits
    .filter(({ account }) => account === address)
    .map(({ nullifier }) => nullifier);
  const known = spentByOperations(book);
  const found = [
    ...book.exits,
    ...seen,
    ...(isComplete ? exitsBetweenOperations(runtime, book) : []),
    ...toldExits(runtime, book),
  ];
  book.exits = [...new Set(found)].filter((nullifier) => !known.has(nullifier));
}

/** Public nodes forget the withdrawal after some days, so the others are told. */
export async function reportExit(
  runtime: Runtime,
  book: Book,
  { now }: AccountState,
): Promise<void> {
  const [nullifier] = book.exits;
  if (!now || nullifier === undefined) {
    return;
  }
  const isTold = itemsOf(book, now.team.hash).some(
    ({ message }) =>
      message.kind === 'closed' && book.exits.includes(message.nullifier),
  );
  if (!isTold) {
    await post(runtime, book, now, { kind: 'closed', nullifier });
  }
}
