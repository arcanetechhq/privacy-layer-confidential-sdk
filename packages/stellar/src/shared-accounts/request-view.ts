import { willApprove } from './agreed.js';
import { isUnsent, type Book, type Runtime, type TeamEntry } from './book.js';
import { canCancel } from './carry.js';
import { fieldHex, samePoint, type Pair } from './core.js';
import { namer } from './namer.js';
import { subjectOf } from './passing.js';
import { withReceipt, type Receipt } from './receipts.js';
import { kindOf, payeeOf, summarize, type RequestSummary } from './requests.js';
import { recordNullifier } from './scan.js';
import { senderOf } from './sending.js';
import type { AccountState, RequestState, RequestStatus } from './state.js';

export type SharedAccountRequest = {
  id: string;
  kind: 'payment' | 'withdrawal' | 'merge' | 'team-change';
  status: RequestStatus;
  author: string | undefined;
  /** Unix time in milliseconds. */
  expiresAt: number;
  /** Said by the author, unix time in milliseconds. Missing when it can not be true. */
  createdAt?: number;
  /** Computed from what is signed. Empty for a merge and for a team change. */
  summary: RequestSummary;
  /**
   * Whom the request pays. `approve()` and `send()` throw `payee_changed`
   * when the signed payment goes to anybody else.
   */
  recipient?: string;
  /** Only for a team change. */
  newTeam?: { members: string[]; threshold: number };
  /** Only for a team change: the team before it. Missing for somebody who was not in that team. */
  formerTeam?: { members: string[]; threshold: number };
  /** The member who sends the request right now. Until it is done or has failed nobody can stop it. */
  sendingBy?: string;
  /** It was cancelled or refused when somebody was already sending it. The end is known when `sendingBy` is gone. */
  isStopLate: boolean;
  /** This person has agreed in the wallet, and their approval is added when everybody has confirmed. */
  willApprove: boolean;
  /** When the request was closed, unix time in milliseconds. Missing while it is open, and when nobody told. */
  closedAt?: number;
  /** For a request with the status `done`: the members who approved it then. */
  approvedBy: string[];
  approvalsNeeded: number;
  /** Members of the next team who have confirmed that they hold its secrets. */
  confirmedBy: string[];
  declinedBy: string[];
  canConfirm: boolean;
  canApprove: boolean;
  canSend: boolean;
  /** Only the author can, and nobody while the request is being sent. */
  canCancel: boolean;
  /** Something this person said about the request has not reached the exchange. `exportRequest()` passes it on. */
  isUnsent: boolean;
  /** Only for a request with the status `done`, and only when a member saw it in time. */
  receipt?: Receipt;
};

const isIn = (list: readonly { pub: Pair }[], person: Pair): boolean =>
  list.some(({ pub }) => samePoint(pub, person));

type Actions = Pick<SharedAccountRequest, 'canConfirm' | 'canApprove' | 'canSend'>;

function actionsOf(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  request: RequestState,
): Actions {
  if (request.status !== 'open') {
    return { canConfirm: false, canApprove: false, canSend: false };
  }
  const has = (list: readonly { pub: Pair }[]) => isIn(list, runtime.me);
  const next = request.message.request.newTeam;
  const isConfirmed =
    !next || next.pubs.every((pub) => isIn(request.confirmations, pub));
  const holdsNext = !next || book.teams.some(({ team }) => team.hash === next.hash);
  const { now } = state;
  const isApproved =
    now !== undefined && BigInt(request.approvals.length) >= now.team.threshold;
  return {
    canConfirm: next !== undefined && holdsNext && !has(request.confirmations),
    canApprove: now !== undefined && isConfirmed && !has(request.approvals),
    canSend: isApproved && isConfirmed && holdsNext,
  };
}

/** The operation after which the record this team change was made for is gone. */
const outdatedBy = (book: Book, record: bigint | undefined) =>
  book.operations.find((operation) => recordNullifier(operation) === record);

const notLater = ({ now }: Runtime, time: number | undefined) =>
  time === undefined ? undefined : Math.min(time, now());

/** The author can write anything here, so an impossible time is not shown. */
function createdAt(
  runtime: Runtime,
  { message }: RequestState,
): Pick<SharedAccountRequest, 'createdAt'> {
  const { at, expiresAt } = message;
  if (at === undefined || at <= 0n || at > expiresAt) {
    return {};
  }
  return { createdAt: Math.min(Number(at), runtime.now()) };
}

/** The refusal after which too few were left to approve. Later ones change nothing. */
function declinedAt({
  declinedAt: said,
  team,
  approvals,
}: RequestState): number | undefined {
  if (!team) {
    return undefined;
  }
  const { pubs, threshold } = team.team;
  const signers = new Set(approvals.map(({ pub }) => pub.join(',')));
  const members = new Set(pubs.map((pub) => pub.join(',')));
  const times = [...said].filter(([who]) => members.has(who) && !signers.has(who));
  const last = times[pubs.length - Number(threshold)] ?? [...said].at(-1);
  return last?.[1];
}

function closedAt(
  runtime: Runtime,
  book: Book,
  request: RequestState,
): number | undefined {
  const { status, message, operation } = request;
  switch (status) {
    case 'done': {
      return operation && withReceipt(book, operation.at).receipt?.time;
    }
    case 'cancelled': {
      return notLater(runtime, request.cancelledAt);
    }
    case 'declined': {
      return notLater(runtime, declinedAt(request));
    }
    case 'expired': {
      return Number(message.expiresAt);
    }
    case 'outdated': {
      const last = outdatedBy(book, message.request.record);
      return last && withReceipt(book, last.at).receipt?.time;
    }
    default: {
      return undefined;
    }
  }
}

const teamOf = ({ members, team }: TeamEntry) => ({
  members: [...members],
  threshold: Number(team.threshold),
});

function teamsOf({
  message,
  team,
}: RequestState): Pick<SharedAccountRequest, 'newTeam' | 'formerTeam'> {
  if (message.kind !== 'change') {
    return {};
  }
  const threshold = Number(message.request.newTeam?.threshold ?? 0n);
  return {
    newTeam: { members: [...message.members], threshold },
    ...(team ? { formerTeam: teamOf(team) } : {}),
  };
}

/** While somebody sends the request a "no" decides nothing, so it is not shown as closed. */
function progressOf(
  runtime: Runtime,
  book: Book,
  request: RequestState,
  name: (pub: Pair) => string | undefined,
): Pick<SharedAccountRequest, 'status' | 'sendingBy' | 'isStopLate' | 'closedAt'> {
  const { status } = request;
  const sender = senderOf(runtime, request);
  if (sender) {
    const isStopLate = status !== 'open';
    return { status: 'open', sendingBy: name(sender) ?? '', isStopLate };
  }
  const closed = closedAt(runtime, book, request);
  return {
    status,
    isStopLate: false,
    ...(closed === undefined ? {} : { closedAt: closed }),
  };
}

export function viewRequest(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  request: RequestState,
): SharedAccountRequest {
  const { message } = request;
  const name = namer(book, state, request);
  const names = (pubs: readonly Pair[]) => [
    ...new Set(pubs.map((pub) => name(pub)).filter((address) => address !== undefined)),
  ];
  const isChange = message.kind === 'change';
  const recipient = isChange ? undefined : payeeOf(message);
  return {
    id: fieldHex(message.request.id),
    kind: isChange ? 'team-change' : kindOf(message.request),
    ...progressOf(runtime, book, request, name),
    author: request.vouched.size > 0 ? name(request.author) : undefined,
    expiresAt: Number(message.expiresAt),
    ...createdAt(runtime, request),
    summary: summarize(message.request),
    ...(recipient ? { recipient } : {}),
    ...teamsOf(request),
    willApprove: willApprove(runtime, book, request),
    approvedBy: names(request.approvals.map(({ pub }) => pub)),
    approvalsNeeded: Number(request.team?.team.threshold ?? 0n),
    confirmedBy: names(request.confirmations.map(({ pub }) => pub)),
    declinedBy: names(request.declinedBy),
    ...actionsOf(runtime, book, state, request),
    canCancel: canCancel(runtime, state, request) && !senderOf(runtime, request),
    isUnsent: book.items.some(
      (item) => isUnsent(item) && subjectOf(item.message) === message.request.id,
    ),
    ...(request.operation ? withReceipt(book, request.operation.at) : {}),
  };
}
