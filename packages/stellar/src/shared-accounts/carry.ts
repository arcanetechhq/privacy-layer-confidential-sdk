import type { Book, Runtime } from './book.js';
import { post } from './channels.js';
import { samePoint } from './core.js';
import { SharedAccountError } from './errors.js';
import { itemsOf } from './intake.js';
import type { PaymentMessage, SharedMessage } from './messages.js';
import { requireNotSending, senderOf } from './sending.js';
import { readState, type AccountState, type RequestState } from './state.js';
import type { Store } from './store.js';
import { canBeApproved } from './voting.js';

/**
 * What the author owes the team in force about an own payment: new members and those who were out do
 * not know what was said before. They are told whether it is open, cancelled or refused.
 */
function wordOwed(
  { me }: Runtime,
  book: Book,
  request: RequestState & { message: PaymentMessage },
): SharedMessage | undefined {
  const { status, team, message, approvals } = request;
  const { id } = message.request;
  if (!team) {
    return undefined;
  }
  const said = itemsOf(book, team.team.hash);
  const hasSaid = (kind: 'request' | 'cancel') =>
    said.some(
      ({ message: known, from }) =>
        known.kind === kind &&
        (known.kind === 'request' ? known.request.id : known.request) === id &&
        samePoint(from, me),
    );
  if (status === 'open') {
    return hasSaid('request') ? undefined : message;
  }
  if (status === 'cancelled') {
    return hasSaid('cancel') ? undefined : { kind: 'cancel', request: id };
  }
  const declinedBy = said.flatMap(({ message: known, from }) =>
    known.kind === 'decline' && known.request === id ? [from] : [],
  );
  const isRefusalUnknown =
    status === 'declined' &&
    !hasSaid('cancel') &&
    canBeApproved({ team, approvals, declinedBy });
  return isRefusalUnknown
    ? { kind: 'cancel', request: id, isRefused: true }
    : undefined;
}

const isPayment = (
  request: RequestState,
): request is RequestState & { message: PaymentMessage } =>
  request.message.kind === 'request';

async function carryOwn(runtime: Runtime, book: Book): Promise<void> {
  for (const request of readState(runtime, book).requests.values()) {
    const isOwn = isPayment(request) && samePoint(request.author, runtime.me);
    const isOver = BigInt(runtime.now()) > request.message.expiresAt;
    if (!isOwn || isOver || !request.team || senderOf(runtime, request)) {
      continue;
    }
    const word = wordOwed(runtime, book, request);
    if (word) {
      await post(runtime, book, request.team, word);
    }
  }
}

export async function carryRequests(
  runtime: Runtime,
  { books }: Store,
  isUpToDate: (book: Book) => boolean,
): Promise<void> {
  for (const book of books.filter((known) => isUpToDate(known))) {
    await carryOwn(runtime, book);
  }
}

/** The author may cancel also what they no longer know to be open after they were out of the team. */
export const canCancel = (
  runtime: Runtime,
  { now }: AccountState,
  { author, status, message }: RequestState,
): boolean =>
  now !== undefined &&
  samePoint(author, runtime.me) &&
  (status === 'open' || (status === 'outdated' && message.kind === 'request'));

export function requireCancellable(
  runtime: Runtime,
  state: AccountState,
  request: RequestState,
): void {
  if (!canCancel(runtime, state, request)) {
    throw new SharedAccountError(
      'request_not_open',
      'Only the author cancels a request, and only while it is not closed.',
    );
  }
  requireNotSending(runtime, request);
}
