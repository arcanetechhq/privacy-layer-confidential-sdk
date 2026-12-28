import { operationKey, type Book, type Runtime, type TeamEntry } from './book.js';
import { post } from './channels.js';
import { itemsOf } from './intake.js';
import { withReceipt } from './receipts.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import type { AccountState } from './state.js';

const PAYMENTS_PER_MESSAGE = 50;

/** Many payments fit in one message, so a stranger who sends dust does not fill the channel. */
async function reportPayments(
  runtime: Runtime,
  book: Book,
  now: TeamEntry,
): Promise<void> {
  const told = new Set(
    itemsOf(book, now.team.hash).flatMap(({ message }) =>
      message.kind === 'payments' ? message.payments.map(({ note }) => note.index) : [],
    ),
  );
  const fresh = book.incoming
    .filter(({ published }) => !told.has(published.index))
    .map(({ published }) => ({
      note: published,
      ...withReceipt(book, published.index),
    }));
  for (let from = 0; from < fresh.length; from += PAYMENTS_PER_MESSAGE) {
    const payments = fresh.slice(from, from + PAYMENTS_PER_MESSAGE);
    await post(runtime, book, now, { kind: 'payments', payments });
  }
}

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
        await post(runtime, book, entry, {
          kind: 'operation',
          operation,
          ...withReceipt(book, operation.at),
        });
      }
    }
  }
  await reportPayments(runtime, book, now);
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
      await post(runtime, book, now, message);
      here.add(message.confirmation.S);
    }
  }
}
