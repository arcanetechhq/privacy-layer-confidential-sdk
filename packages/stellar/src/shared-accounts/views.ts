import type { Book, BookStatus, Runtime, TeamEntry } from './book.js';
import { plainText } from './book.js';
import { contractFromPair, fieldHex, samePoint, type Pair } from './core.js';
import { summarize, type RequestSummary } from './requests.js';
import type { AccountState, RequestState, RequestStatus } from './state.js';

export type SharedAccountMember = {
  /** Wallet address. */
  address: string;
  isMe: boolean;
  /** This person has opened the account at least once. */
  hasOpened: boolean;
};

export type SharedAccountTeam = {
  members: SharedAccountMember[];
  /** How many approvals a request needs. */
  threshold: number;
};

export type SharedAccountRequest = {
  id: string;
  kind: 'payment' | 'withdrawal' | 'merge' | 'team-change';
  status: RequestStatus;
  author: string | undefined;
  /** Unix time in milliseconds. */
  expiresAt: number;
  comment: string;
  /** Computed from what is signed. Empty for a merge and for a team change. */
  summary: RequestSummary;
  /** Only for a team change. */
  newTeam?: { members: string[]; threshold: number };
  approvedBy: string[];
  approvalsNeeded: number;
  /** Members of the next team who have confirmed that they hold its secrets. */
  confirmedBy: string[];
  declinedBy: string[];
  canConfirm: boolean;
  canApprove: boolean;
  canSend: boolean;
};

export type SharedAccountView = {
  id: string;
  /** Stellar address. Anybody can pay to it privately. */
  address: string;
  name: string;
  /** `new` until this person adds or hides the account. */
  status: BookStatus;
  /** False for somebody who has left, and for somebody whose joining is not finished. */
  isMember: boolean;
  /** False while the pool shows an operation this device has not seen. Then nothing can be signed. */
  isUpToDate: boolean;
  team: SharedAccountTeam | undefined;
  balances: { asset: string; amount: bigint; parts: number }[];
  /** Payments that can never be spent, because their sender made them wrong. */
  unreadablePayments: number;
  requests: SharedAccountRequest[];
};

const addressOf = (entry: TeamEntry | undefined, pub: Pair): string | undefined => {
  const place = entry?.team.pubs.findIndex((known) => samePoint(known, pub)) ?? -1;
  return entry?.members[place];
};

/** People are named by the team in force, or by any other team this person knows. */
function namer(book: Book, state: AccountState): (pub: Pair) => string | undefined {
  const entries = [state.now, ...book.teams];
  return (pub) => {
    const entry = entries.find((known) => addressOf(known, pub) !== undefined);
    return addressOf(entry, pub);
  };
}

function viewTeam(
  runtime: Runtime,
  book: Book,
  now: TeamEntry | undefined,
): SharedAccountTeam | undefined {
  if (!now) {
    return undefined;
  }
  const seen = new Set(book.items.map(({ from }) => from.join(',')));
  return {
    threshold: Number(now.team.threshold),
    members: now.team.pubs.map((pub, place) => ({
      address: now.members[place] ?? '',
      isMe: samePoint(pub, runtime.me),
      hasOpened: seen.has(pub.join(',')),
    })),
  };
}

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
  const has = (list: readonly { pub: Pair }[]) =>
    list.some(({ pub }) => samePoint(pub, runtime.me));
  const next = request.message.request.newTeam;
  const isConfirmed = !next || request.confirmations.length >= next.pubs.length;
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

function viewRequest(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  request: RequestState,
): SharedAccountRequest {
  const { message } = request;
  const name = namer(book, state);
  const names = (pubs: readonly Pair[]) => [
    ...new Set(pubs.map((pub) => name(pub)).filter((address) => address !== undefined)),
  ];
  const isChange = message.kind === 'change';
  return {
    id: fieldHex(message.request.id),
    kind: isChange ? 'team-change' : message.purpose,
    status: request.status,
    author: name(request.author),
    expiresAt: Number(message.expiresAt),
    comment: isChange ? '' : plainText(message.comment),
    summary: summarize(message.request),
    ...(isChange
      ? {
          newTeam: {
            members: [...message.members],
            threshold: Number(message.request.newTeam?.threshold ?? 0n),
          },
        }
      : {}),
    approvedBy: names(request.approvals.map(({ pub }) => pub)),
    approvalsNeeded: Number(state.now?.team.threshold ?? 0n),
    confirmedBy: names(request.confirmations.map(({ pub }) => pub)),
    declinedBy: names(request.declinedBy),
    ...actionsOf(runtime, book, state, request),
  };
}

function balances({ money }: AccountState): SharedAccountView['balances'] {
  const totals = new Map<string, { asset: string; amount: bigint; parts: number }>();
  for (const note of money) {
    const asset = contractFromPair(note.asset);
    const known = totals.get(asset) ?? { asset, amount: 0n, parts: 0 };
    totals.set(asset, {
      asset,
      amount: known.amount + note.value,
      parts: known.parts + 1,
    });
  }
  return [...totals.values()];
}

function currentName(book: Book): string {
  const renamed = book.items.findLast(({ message }) => message.kind === 'rename');
  return renamed?.message.kind === 'rename'
    ? plainText(renamed.message.name)
    : book.name;
}

export function viewAccount(
  runtime: Runtime,
  book: Book,
  known: { state: AccountState; address: string; isUpToDate: boolean },
): SharedAccountView {
  const { state } = known;
  return {
    id: fieldHex(book.account.id),
    address: known.address,
    name: currentName(book),
    status: book.status,
    isMember: state.now !== undefined,
    isUpToDate: known.isUpToDate,
    team: viewTeam(runtime, book, state.now),
    balances: state.now ? balances(state) : [],
    unreadablePayments: book.unreadable.length,
    requests: [...state.requests.values()].map((request) =>
      viewRequest(runtime, book, state, request),
    ),
  };
}
