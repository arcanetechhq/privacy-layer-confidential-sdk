import { operationKey, type Book, type Runtime, type TeamEntry } from './book.js';
import { post } from './channels.js';
import { itemsOf } from './intake.js';
import { withReceipt } from './receipts.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import type { AccountState, RequestState } from './state.js';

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

/** Only what was found valid, once for each member, so nobody can fill another channel through this device. */
async function passTo(
  runtime: Runtime,
  book: Book,
  entry: TeamEntry,
  { message, confirmations }: RequestState,
): Promise<void> {
  const { id } = message.request;
  const here = new Set(
    itemsOf(book, entry.team.hash).flatMap((item) =>
      item.message.kind === 'confirmation' && item.message.request === id
        ? [textOf(item.message.confirmation)]
        : [],
    ),
  );
  for (const confirmation of confirmations) {
    if (!here.has(textOf(confirmation))) {
      await post(runtime, book, entry, {
        kind: 'confirmation',
        request: id,
        confirmation,
      });
    }
  }
}

const textOf = ({ pub, R8, S, leaf }: RequestState['confirmations'][number]): string =>
  [...pub, ...R8, S, leaf].join(',');

/**
 * A newcomer confirms in the channel of the next team, and those who stay in the present one. Neither those
 * who leave nor the newcomers read both, so somebody who does passes the confirmations on.
 */
export async function passConfirmations(
  runtime: Runtime,
  book: Book,
  { now, requests }: AccountState,
): Promise<void> {
  if (!now) {
    return;
  }
  for (const request of requests.values()) {
    const { message, teams, status } = request;
    if (status !== 'open' || message.kind !== 'change') {
      continue;
    }
    await passTo(runtime, book, now, request);
    const next = message.request.newTeam?.hash;
    // The request is in the channel of the next team only when somebody new has to read it there.
    const entry = book.teams.find(({ team }) => team.hash === next);
    if (next !== undefined && teams.has(next) && entry) {
      await passTo(runtime, book, entry, request);
    }
  }
}
