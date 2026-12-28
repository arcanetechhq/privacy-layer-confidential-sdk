import { SharedAccountError } from './errors.js';
import type { PublishedPayment } from './messages.js';
import {
  addNote,
  addOperation,
  operationKey,
  type Book,
  type Runtime,
} from './book.js';
import { reportExit, takeExits } from './closing.js';
import {
  core,
  type PlacedNote,
  type PublishedNote,
  type PublishedOperation,
} from './core.js';
import type { PoolSnapshot } from './ports.js';
import { takeReceipts } from './receipts.js';
import { passConfirmations, report } from './reporting.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import { readState, type AccountState } from './state.js';

const NULLIFIERS = 4;
const OUTPUTS = 4;

function takePoolOperations(
  runtime: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
): void {
  if (book.seen.teams !== book.teams.length) {
    book.seen.operations = 0;
  }
  const spenders = recordSpenders(book, scanBook(runtime, book));
  for (const operation of snapshot.operations) {
    if (operation.at < book.seen.operations) {
      continue;
    }
    const [record] = scanBook(runtime, book, [operation]).records;
    if (record) {
      spenders.set(core.recordOf(book.account, record), record.policy.hash);
    }
    if (record || spenders.has(recordNullifier(operation))) {
      addOperation(book, operation);
    }
    book.seen.operations = operation.at + OUTPUTS;
  }
  book.seen.teams = book.teams.length;
}

function takeNote(book: Book, published: PublishedNote): void {
  try {
    const note = core.openIncomingNote(book.account, published);
    if (note && !book.incoming.some((known) => known.note.index === note.index)) {
      book.incoming.push({ note, published });
    }
  } catch {
    if (!book.unreadable.includes(published.index)) {
      book.unreadable.push(published.index);
    }
  }
}

function takePoolNotes(book: Book, snapshot: PoolSnapshot): void {
  for (const published of snapshot.notes) {
    if (published.index < book.seen.notes) {
      continue;
    }
    if (snapshot.leaves[published.index] === published.leaf) {
      takeNote(book, published);
    }
    book.seen.notes = published.index + 1;
  }
}

/** A member may tell about an operation the network no longer remembers. It counts only if the pool confirms it. */
async function isInPool(
  runtime: Runtime,
  { signals, at }: PublishedOperation,
  snapshot: PoolSnapshot,
): Promise<boolean> {
  const from = core.SHARED_SIGNAL.commitments;
  const leaves = snapshot.leaves.slice(at, at + OUTPUTS);
  if (leaves.some((leaf, index) => leaf !== signals[from + index])) {
    return false;
  }
  const spent = await Promise.all(
    signals
      .slice(0, NULLIFIERS)
      .map((nullifier) => runtime.config.pool.isSpent(nullifier)),
  );
  return !spent.includes(false);
}

/** Takes the payments that are in the pool and returns all that may still turn out to be true. */
function takePayments(
  book: Book,
  payments: readonly PublishedPayment[],
  { leaves }: PoolSnapshot,
): PublishedPayment[] {
  return payments.filter(({ note }) => {
    if (leaves[note.index] === note.leaf) {
      takeNote(book, note);
      return true;
    }
    return note.index >= leaves.length;
  });
}

async function takeReported(
  runtime: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
): Promise<void> {
  const known = new Set(book.operations.map((operation) => operationKey(operation)));
  const kept: Book['items'] = [];
  for (const item of book.items) {
    const { message } = item;
    let keep = true;
    if (message.kind === 'payments') {
      const payments = takePayments(book, message.payments, snapshot);
      if (payments.length > 0) {
        kept.push({ ...item, message: { ...message, payments } });
      }
      continue;
    }
    if (message.kind === 'operation' && !known.has(operationKey(message.operation))) {
      const { operation } = message;
      const isWritten = operation.at + OUTPUTS <= snapshot.leaves.length;
      keep = !isWritten || (await isInPool(runtime, operation, snapshot));
      if (isWritten && keep) {
        addOperation(book, operation);
      }
    }
    if (keep) {
      kept.push(item);
    }
  }
  book.items = kept;
}

function leafOf(note: PlacedNote): bigint | undefined {
  try {
    return core.noteLeaf(note);
  } catch {
    return undefined;
  }
}

function takeHanded(book: Book, snapshot: PoolSnapshot): void {
  for (const { message } of book.items) {
    if (message.kind !== 'change') {
      continue;
    }
    for (const listed of message.request.money ?? []) {
      const note = { ...listed, nkCommit: book.account.id };
      if (snapshot.leaves[note.index] === leafOf(note)) {
        addNote(book.handed, note);
      }
    }
  }
}

/** Finds out what was spent by something this person has not seen. `false` when the account acted without their knowledge. */
async function checkSpent(
  runtime: Runtime,
  book: Book,
  state: AccountState,
): Promise<boolean> {
  const { account } = book;
  const isSpent = (nullifier: bigint) => runtime.config.pool.isSpent(nullifier);
  const notes = await Promise.all(
    state.money.map(async (note) => {
      const nullifier = core.noteNullifier(account, note);
      return (await isSpent(nullifier)) ? nullifier : undefined;
    }),
  );
  book.spent.push(...notes.filter((nullifier) => nullifier !== undefined));
  if (state.record === undefined) {
    return true;
  }
  return !(await isSpent(core.recordOf(account, state.record)));
}

/** `complete` is false when the account did something this person cannot see. Then nothing may be signed or sent. */
export async function syncPool(
  runtime: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
  kept: readonly PublishedNote[] = [],
): Promise<{ complete: boolean }> {
  for (const note of kept) {
    takeNote(book, note);
  }
  await takeReported(runtime, book, snapshot);
  takePoolOperations(runtime, book, snapshot);
  takePoolNotes(book, snapshot);
  takeHanded(book, snapshot);
  takeReceipts(book, snapshot);
  const before = readState(runtime, book);
  const complete = await checkSpent(runtime, book, before);
  // Those outside the team in force do not see its operations.
  const seesAll = complete && before.record !== undefined;
  await takeExits(runtime, book, snapshot, seesAll);
  const state = readState(runtime, book);
  await reportExit(runtime, book, state);
  try {
    await report(runtime, book, state);
    await passConfirmations(runtime, book, state);
  } catch (error) {
    // What was not told today is told at a later sync. Nobody is stopped from reading by a full channel.
    if (!(error instanceof SharedAccountError && error.code === 'channel_full')) {
      throw error;
    }
  }
  return { complete };
}
