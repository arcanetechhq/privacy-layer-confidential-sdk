import { signRequest } from './actions.js';
import { forgetAgreed, isOver, type Agreed } from './agreed.js';
import { viewId, type Book } from './book.js';
import { fieldHex, samePoint } from './core.js';
import { SharedAccountError } from './errors.js';
import { readState, type RequestState } from './state.js';
import { consentText } from './wallet-consent.js';
import type { Workspace } from './workspace.js';

/** The approval covers what everybody confirmed, so it cannot be made earlier. */
const isConfirmed = ({ message, confirmations }: RequestState): boolean =>
  (message.request.newTeam?.pubs ?? []).every((pub) =>
    confirmations.some((known) => samePoint(known.pub, pub)),
  );

async function signOne(
  workspace: Workspace,
  book: Book,
  { request: id, text }: Agreed,
): Promise<void> {
  const { runtime } = workspace;
  const opened = await workspace.open(viewId(book));
  const request = opened.state.requests.get(id);
  if (!request || isOver(runtime, request)) {
    forgetAgreed(book, id);
    return;
  }
  const { message, author } = request;
  const isSame =
    samePoint(author, runtime.me) &&
    message.kind === 'change' &&
    (await consentText(runtime, book, 'Propose', message)) === text;
  if (isSame) {
    await signRequest(
      { runtime, opened },
      {
        requestId: fieldHex(id),
        text: await consentText(runtime, book, 'Approve', message),
      },
    );
  }
  forgetAgreed(book, id);
}

/**
 * What this device owes the others: the approvals people have already agreed to, and their open requests for a new team. Everything is checked as before any other approval.
 * What needs the attention of a person is left to them.
 */
export async function payDebts(workspace: Workspace): Promise<void> {
  const { runtime, store } = workspace;
  for (const book of store.books.filter(({ agreed }) => agreed)) {
    const { requests } = readState(runtime, book);
    for (const agreed of book.agreed ?? []) {
      const request = requests.get(agreed.request);
      if (request && !isOver(runtime, request) && !isConfirmed(request)) {
        continue;
      }
      try {
        await signOne(workspace, book, agreed);
      } catch (error) {
        const needsPerson =
          error instanceof SharedAccountError && error.code !== 'account_is_behind';
        if (needsPerson) {
          forgetAgreed(book, agreed.request);
        }
      }
    }
  }
  await workspace.carry();
}
