import type { Book, Item } from './book.js';
import { samePoint } from './core.js';
import { hasRightId, type ChangeMessage, type PaymentMessage } from './messages.js';
import type { RequestState } from './state.js';

type RequestMessage = PaymentMessage | ChangeMessage;

const isRequest = (message: Item['message']): message is RequestMessage =>
  message.kind === 'request' || message.kind === 'change';

function newRequest({
  message,
  from,
}: Item & { message: RequestMessage }): RequestState {
  return {
    message,
    author: message.author ?? from,
    vouched: new Set(),
    teams: new Set(),
    status: hasRightId(message) ? 'open' : 'invalid',
    team: undefined,
    approvals: [],
    confirmations: [],
    declinedBy: [],
    declinedAt: new Map(),
    sending: new Map(),
  };
}

/** The requests the members told each other about, without the answers to them. */
export function collectRequests(book: Book): Map<bigint, RequestState> {
  const requests = new Map<bigint, RequestState>();
  for (const { message, from, team } of book.items) {
    if (!isRequest(message)) {
      continue;
    }
    const { id } = message.request;
    const said = newRequest({ message, from, team });
    let known = requests.get(id);
    if (!known || (known.status === 'invalid' && said.status === 'open')) {
      known = said;
      requests.set(id, known);
    }
    if (said.status !== known.status) {
      continue;
    }
    known.teams.add(team);
    if (samePoint(from, known.author)) {
      // Others may have repeated it with something else in it.
      known.message = known.vouched.size === 0 ? message : known.message;
      known.vouched.add(team);
    }
  }
  return requests;
}
