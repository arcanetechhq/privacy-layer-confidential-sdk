import type { Book, Runtime } from './book.js';
import { post } from './channels.js';
import { samePoint } from './core.js';
import { itemsOf } from './intake.js';
import { readState, type AccountState, type RequestState } from './state.js';
import type { Store } from './store.js';

/**
 * Brings an own payment request to the team in force. New members see it then, know who may cancel
 * it, and members who were out learn that it is still open.
 */
export async function carryRequest(
  runtime: Runtime,
  book: Book,
  { now }: Pick<AccountState, 'now'>,
  { message, author }: RequestState,
): Promise<void> {
  if (!now || message.kind !== 'request' || !samePoint(author, runtime.me)) {
    return;
  }
  const isThere = itemsOf(book, now.team.hash).some(
    ({ message: known, from }) =>
      known.kind === 'request' &&
      known.request.id === message.request.id &&
      samePoint(from, runtime.me),
  );
  if (!isThere) {
    await post(runtime, book, now, message);
  }
}

export async function carryRequests(
  runtime: Runtime,
  { books }: Store,
  isUpToDate: (book: Book) => boolean,
): Promise<void> {
  for (const book of books.filter((known) => isUpToDate(known))) {
    const state = readState(runtime, book);
    for (const request of state.requests.values()) {
      if (request.status === 'open') {
        await carryRequest(runtime, book, state, request);
      }
    }
  }
}
