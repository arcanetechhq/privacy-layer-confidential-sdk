import { operationKey, type Book, type Runtime } from './book.js';
import { itemsOf, post } from './channels.js';
import { withReceipt } from './receipts.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import type { AccountState } from './state.js';

/** Tells the others what the network will forget. */
export async function report(
  runtime: Runtime,
  book: Book,
  state: AccountState,
): Promise<void> {
  const { now } = state;
  if (!now) {
    return;
  }
  const spenders = recordSpenders(book, scanBook(runtime, book));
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
        await post(runtime, entry, {
          kind: 'operation',
          operation,
          ...withReceipt(book, operation.at),
        });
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
      await post(runtime, now, {
        kind: 'incoming',
        note: published,
        ...withReceipt(book, published.index),
      });
    }
  }
}

/** A newcomer confirms in the channel of the next team. Those who leave do not see it, so somebody passes it on. */
export async function passConfirmations(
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
