import type { Book, Runtime } from './book.js';
import { core, samePoint } from './core.js';
import type { RequestState } from './state.js';

export type Agreed = { request: bigint; text: string };

/** The author of a team change agrees to it in the wallet once, before the others can confirm it. */
export function agree(book: Book, agreed: Agreed): void {
  book.agreed = [...(book.agreed ?? []), agreed];
}

export function forgetAgreed(book: Book, request: bigint): void {
  const rest = (book.agreed ?? []).filter((known) => known.request !== request);
  if (rest.length > 0) {
    book.agreed = rest;
  } else {
    delete book.agreed;
  }
}

/** Nothing is left to do: it is closed, or this person has answered it. */
export const isOver = ({ me }: Runtime, request: RequestState): boolean =>
  request.status !== 'open' ||
  request.approvals.some(({ pub }) => samePoint(pub, me)) ||
  core.inTeam(request.declinedBy, me);

/** True when the approval of this person will be added without asking again. */
export const willApprove = (runtime: Runtime, book: Book, request: RequestState) =>
  !isOver(runtime, request) &&
  (book.agreed ?? []).some((known) => known.request === request.message.request.id);
