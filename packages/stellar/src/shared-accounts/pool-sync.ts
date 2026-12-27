import {
  addNote,
  addOperation,
  operationKey,
  type Book,
  type Runtime,
} from './book.js';
import { itemsOf, post } from './channels.js';
import {
  core,
  type PlacedNote,
  type PublishedNote,
  type PublishedOperation,
} from './core.js';
import type { PoolSnapshot } from './ports.js';
import { readState, scanBook, type AccountState } from './state.js';

const NULLIFIERS = 4;
const OUTPUTS = 4;
const RECORD_NULLIFIER = 2;

/** Which team held the record that each nullifier spends. */
function recordSpenders(runtime: Runtime, book: Book): Map<bigint, bigint> {
  const { account } = book;
  const spenders = new Map([[core.recordOf(account), account.genesis.hash]]);
  for (const record of scanBook(runtime, book).records) {
    spenders.set(core.recordOf(account, record), record.policy.hash);
  }
  return spenders;
}

const recordNullifier = ({ signals }: PublishedOperation): bigint =>
  signals[RECORD_NULLIFIER] ?? 0n;

function takePoolOperations(
  runtime: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
): void {
  if (book.seen.teams !== book.teams.length) {
    book.seen.operations = 0;
  }
  const spenders = recordSpenders(runtime, book);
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
    if (message.kind === 'incoming') {
      const { leaf, index } = message.note;
      keep = index >= snapshot.leaves.length || snapshot.leaves[index] === leaf;
      if (snapshot.leaves[index] === leaf) {
        takeNote(book, message.note);
      }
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

/** Tells the others what the network will forget. */
async function report(
  runtime: Runtime,
  book: Book,
  state: AccountState,
): Promise<void> {
  const { now } = state;
  if (!now) {
    return;
  }
  const spenders = recordSpenders(runtime, book);
  for (const operation of book.operations) {
    const key = operationKey(operation);
    const targets = new Set([
      now.team.hash,
      spenders.get(recordNullifier(operation)) ?? now.team.hash,
    ]);
    for (const entry of book.teams.filter(({ team }) => targets.has(team.hash))) {
      const isKnown = itemsOf(book, entry.team.hash).some(
        ({ message }) =>
          message.kind === 'operation' && operationKey(message.operation) === key,
      );
      if (!isKnown) {
        await post(runtime, entry, { kind: 'operation', operation });
      }
    }
  }
  const told = new Set(
    itemsOf(book, now.team.hash).flatMap(({ message }) =>
      message.kind === 'incoming' ? [message.note.index] : [],
    ),
  );
  for (const { published } of book.incoming) {
    if (!told.has(published.index)) {
      await post(runtime, now, { kind: 'incoming', note: published });
    }
  }
}

/** A newcomer confirms in the channel of the next team. Those who leave do not see it, so somebody passes it on. */
async function passConfirmations(
  runtime: Runtime,
  book: Book,
  { now, requests }: AccountState,
): Promise<void> {
  if (!now) {
    return;
  }
  const here = new Set(
    itemsOf(book, now.team.hash).flatMap(({ message }) =>
      message.kind === 'confirmation' ? [message.confirmation.S] : [],
    ),
  );
  for (const { message, team } of book.items) {
    if (message.kind !== 'confirmation' || team === now.team.hash) {
      continue;
    }
    const isOpen = requests.get(message.request)?.status === 'open';
    if (isOpen && !here.has(message.confirmation.S)) {
      await post(runtime, now, message);
      here.add(message.confirmation.S);
    }
  }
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
  const complete = await checkSpent(runtime, book, readState(runtime, book));
  const state = readState(runtime, book);
  await report(runtime, book, state);
  await passConfirmations(runtime, book, state);
  return { complete };
}
