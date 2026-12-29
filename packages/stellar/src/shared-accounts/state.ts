import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Item, Runtime, TeamEntry } from './book.js';
import { isClosed } from './closing.js';
import {
  core,
  type FormerTeam,
  type Pair,
  type PublicTeam,
  type PlacedNote,
  type PublishedOperation,
  type TeamRecord,
} from './core.js';
import { requestId, type ChangeMessage, type PaymentMessage } from './messages.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';
import { formerTeams, pastTeams, teamsSinceReturn } from './former-teams.js';
import { goodConfirmations } from './confirmations.js';
import { isMoment } from './sending.js';
import { canBeApproved, goodApprovals, wasDeclined } from './voting.js';

export type RequestStatus =
  /** `declined`: too few members are left to approve it. `closed`: the account was closed before. */
  | 'open'
  | 'done'
  | 'cancelled'
  | 'declined'
  | 'expired'
  | 'outdated'
  | 'invalid'
  | 'closed';

export type RequestState = {
  message: PaymentMessage | ChangeMessage;
  author: Pair;
  /** Everybody who brought it to one of the teams. For a newcomer the first of them need not be the author. */
  tellers: Pair[];
  /** Teams in whose channel the request already is. */
  teams: Set<bigint>;
  status: RequestStatus;
  /** Set when the pool has taken the request. */
  operation?: PublishedOperation;
  /** Whose approvals count: the team that sent it, before that the team in force. */
  team: TeamEntry | undefined;
  approvals: sharedAccount.Signature[];
  confirmations: sharedAccount.Confirmation[];
  declinedBy: Pair[];
  /** Until when each member who sends it may still be sending. */
  sending: Map<string, { from: Pair; until: number; attempts: number }>;
  /** When the first refusal of each member came, as they say. */
  declinedAt: Map<string, number | undefined>;
  /** When its author cancelled it, as they say. */
  cancelledAt?: number;
};

export type AccountState = {
  /** `undefined` when this person is not in the team in force: joins later or has left. */
  record: TeamRecord | null | undefined;
  now: TeamEntry | undefined;
  change: PlacedNote[];
  /** All unspent notes. */
  money: PlacedNote[];
  history: FormerTeam[];
  requests: Map<bigint, RequestState>;
};

const isRequest = (
  message: Item['message'],
): message is PaymentMessage | ChangeMessage =>
  message.kind === 'request' || message.kind === 'change';

function collectRequests(book: Book): Map<bigint, RequestState> {
  const requests = new Map<bigint, RequestState>();
  for (const { message, from, team } of book.items) {
    if (!isRequest(message)) {
      continue;
    }
    const known = requests.get(message.request.id);
    if (known) {
      known.teams.add(team);
      known.tellers.push(from);
      continue;
    }
    requests.set(message.request.id, {
      message,
      author: from,
      tellers: [from],
      teams: new Set([team]),
      status: message.request.id === requestId(message) ? 'open' : 'invalid',
      team: undefined,
      approvals: [],
      confirmations: [],
      declinedBy: [],
      declinedAt: new Map(),
      sending: new Map(),
    });
  }
  return requests;
}

const timeOf = (at: bigint | undefined) => (at === undefined ? undefined : Number(at));

function cancel(state: RequestState, at: bigint | undefined): void {
  if (state.status === 'cancelled') {
    return;
  }
  state.status = 'cancelled';
  const time = timeOf(at);
  if (time !== undefined) {
    state.cancelledAt = time;
  }
}

function addDecline(state: RequestState, from: Pair, at: bigint | undefined): void {
  state.declinedBy.push(from);
  const key = from.join(',');
  if (!state.declinedAt.has(key)) {
    state.declinedAt.set(key, timeOf(at));
  }
}

function addSending(state: RequestState, from: Pair, moment: bigint): void {
  const key = from.join(',');
  const before = state.sending.get(key)?.attempts ?? 0;
  const until = Number(moment);
  const attempts = isMoment(until) ? before + 1 : before;
  state.sending.set(key, { from, until, attempts });
}

function addAnswer(state: RequestState, { message, from }: Item): void {
  switch (message.kind) {
    case 'cancel': {
      if (core.inTeam(state.tellers, from)) {
        cancel(state, message.at);
      }
      break;
    }
    case 'decline': {
      addDecline(state, from, message.at);
      break;
    }
    case 'sending': {
      addSending(state, from, message.until);
      break;
    }
    case 'approval': {
      state.approvals.push(message.signature);
      break;
    }
    case 'confirmation': {
      state.confirmations.push(message.confirmation);
      break;
    }
    // No default
  }
}

function addAnswers(book: Book, requests: Map<bigint, RequestState>): void {
  for (const item of book.items) {
    const { message } = item;
    const isAnswer = 'request' in message && typeof message.request === 'bigint';
    const state = isAnswer ? requests.get(message.request as bigint) : undefined;
    if (state) {
      addAnswer(state, item);
    }
  }
}

function operationOf(
  book: Book,
  { message }: RequestState,
): PublishedOperation | undefined {
  const mark = core.markOf(book.account, message.request.id);
  const place = core.SHARED_SIGNAL.payment;
  return book.operations.find(({ signals }) => signals[place] === mark);
}

function statusOf(
  runtime: Runtime,
  book: Book,
  request: RequestState,
  {
    record,
    past,
    since,
  }: {
    record: AccountState['record'];
    past: readonly PublicTeam[];
    since: ReadonlySet<bigint> | undefined;
  },
): RequestStatus {
  const { message, status } = request;
  if (request.operation) {
    return 'done';
  }
  if (status !== 'open') {
    return status;
  }
  if (isClosed(book)) {
    return 'closed';
  }
  if (BigInt(runtime.now()) > message.expiresAt) {
    return 'expired';
  }
  const isOfOldTeam = since && ![...request.teams].some((team) => since.has(team));
  const outdated =
    isOfOldTeam ||
    (message.kind === 'change' &&
      record !== undefined &&
      message.request.record !== core.recordOf(book.account, record));
  if (outdated) {
    return 'outdated';
  }
  return canBeApproved(request) && !wasDeclined(book, request, past)
    ? 'open'
    : 'declined';
}

export function readState(runtime: Runtime, book: Book): AccountState {
  const scanned = scanBook(runtime, book);
  const { record } = scanned;
  const hash = record === null ? book.account.genesis.hash : record?.policy.hash;
  const now = book.teams.find(({ team }) => team.hash === hash);
  const used = new Set([
    ...book.spent,
    ...book.operations.flatMap(({ signals }) => signals.slice(0, 2)),
  ]);
  const incoming = book.incoming
    .map(({ note }) => note)
    .filter((note) => !used.has(core.noteNullifier(book.account, note)));
  const money = new Map(
    [...scanned.change, ...incoming].map((note) => [note.index, note]),
  );
  const history = formerTeams(book, scanned);
  const past = pastTeams(book, scanned);
  const since = teamsSinceReturn(runtime, book, scanned);
  const requests = collectRequests(book);
  addAnswers(book, requests);
  const spenders = recordSpenders(book, scanned);
  for (const request of requests.values()) {
    const operation = operationOf(book, request);
    if (operation) {
      request.operation = operation;
      const sender = spenders.get(recordNullifier(operation));
      request.team = book.teams.find(({ team }) => team.hash === sender);
    } else {
      request.team = now;
    }
    request.confirmations = goodConfirmations(book, request, now);
    request.approvals = request.team ? goodApprovals(book, request, request.team) : [];
    request.status = statusOf(runtime, book, request, { record, past, since });
  }
  return {
    record,
    now,
    change: scanned.change,
    money: [...money.values()],
    history,
    requests,
  };
}
