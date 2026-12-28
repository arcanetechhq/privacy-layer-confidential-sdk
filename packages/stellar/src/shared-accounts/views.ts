import type { Book, BookStatus, Runtime, TeamEntry } from './book.js';
import { isClosed } from './closing.js';
import { oldCopy, type OldCopy } from './copy-mark.js';
import { namer } from './namer.js';
import { viewId } from './book.js';
import { peopleOf, teamName } from './names.js';
import { contractFromPair, fieldHex, samePoint, type Pair } from './core.js';
import { withReceipt, type Receipt } from './receipts.js';
import { largest, total } from './note-choice.js';
import { canPackInvitation, subjectOf } from './passing.js';
import { kindOf, payeeOf, summarize, type RequestSummary } from './requests.js';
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
  /** Computed from what is signed. Empty for a merge and for a team change. */
  summary: RequestSummary;
  /**
   * Whom the request pays. `approve()` and `send()` throw `payee_changed`
   * when the signed payment goes to anybody else.
   */
  recipient?: string;
  /** Only for a team change. */
  newTeam?: { members: string[]; threshold: number };
  /** For a request with the status `done`: the members who approved it then. */
  approvedBy: string[];
  approvalsNeeded: number;
  /** Members of the next team who have confirmed that they hold its secrets. */
  confirmedBy: string[];
  declinedBy: string[];
  canConfirm: boolean;
  canApprove: boolean;
  canSend: boolean;
  /** Something this person said about the request has not reached the exchange. `exportRequest()` passes it on. */
  isUnsent: boolean;
  /** Only for a request with the status `done`, and only when a member saw it in time. */
  receipt?: Receipt;
};

export type SharedAccountBalance = {
  asset: string;
  amount: bigint;
  /** Into how many parts the money is split. */
  parts: number;
  /** The most one request can spend, fee included. For more, merge parts first. */
  spendableAtOnce: bigint;
};

export type SharedAccountDeposit = {
  asset: string;
  amount: bigint;
  /** Missing when nobody opened the account while the network remembered the payment. */
  receipt?: Receipt;
};

export type SharedAccountView = {
  id: string;
  /** Stellar address. Anybody can pay to it privately. */
  address: string;
  /** The own name of this person for the account, or the name the team gave it. */
  name: string;
  teamName: string;
  /** Names the team gave to people, by wallet address. The names in the own contacts are more reliable. */
  names: Readonly<Record<string, string>>;
  /** `new` until this person adds or hides the account. */
  status: BookStatus;
  /** False for somebody who has left, and for somebody whose joining is not finished. */
  isMember: boolean;
  /** True after the first withdrawal without the services. Then the account neither pays nor changes, its address must not be shown for payments, and the rest of the money leaves the same way. */
  isClosed: boolean;
  /** False while the pool shows an operation this device has not seen. Then nothing can be signed. */
  isUpToDate: boolean;
  /** What is wrong with the last copy of `exportCopy()` on this device: a team change made it `useless`, it is `behind` an operation, or it `lacks_money` that came later. */
  oldCopy: OldCopy | undefined;
  team: SharedAccountTeam | undefined;
  balances: SharedAccountBalance[];
  /** Payments that can never be spent, because their sender made them wrong. */
  unreadablePayments: number;
  /** Members this person has invited, but the exchange has not taken the invitations. */
  unsentInvitations: number;
  /** `exportInvitation()` can make a file for the other members. */
  canExportInvitation: boolean;
  requests: SharedAccountRequest[];
  /** Payments to the account, in the order of the pool. */
  deposits: SharedAccountDeposit[];
};

/** An application shares what it found in the pool even if its owner has not looked at the account. */
const SENT_BY_ITSELF: ReadonlySet<string> = new Set(['operation', 'payments']);

function viewTeam(
  runtime: Runtime,
  book: Book,
  now: TeamEntry | undefined,
): SharedAccountTeam | undefined {
  if (!now) {
    return undefined;
  }
  const seen = new Set(
    book.items
      .filter(({ message }) => !SENT_BY_ITSELF.has(message.kind))
      .map(({ from }) => from.join(',')),
  );
  return {
    threshold: Number(now.team.threshold),
    members: now.team.pubs.map((pub, place) => ({
      address: now.members[place] ?? '',
      isMe: samePoint(pub, runtime.me),
      hasOpened: seen.has(pub.join(',')),
    })),
  };
}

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

function viewRequest(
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
    status: request.status,
    author: name(request.author),
    expiresAt: Number(message.expiresAt),
    summary: summarize(message.request),
    ...(recipient ? { recipient } : {}),
    ...(isChange
      ? {
          newTeam: {
            members: [...message.members],
            threshold: Number(message.request.newTeam?.threshold ?? 0n),
          },
        }
      : {}),
    approvedBy: names(request.approvals.map(({ pub }) => pub)),
    approvalsNeeded: Number(request.team?.team.threshold ?? 0n),
    confirmedBy: names(request.confirmations.map(({ pub }) => pub)),
    declinedBy: names(request.declinedBy),
    ...actionsOf(runtime, book, state, request),
    isUnsent: book.items.some(
      (item) =>
        item.ahead === 'unsent' && subjectOf(item.message) === message.request.id,
    ),
    ...(request.operation ? withReceipt(book, request.operation.at) : {}),
  };
}

const deposits = (book: Book): SharedAccountDeposit[] =>
  book.incoming
    .map(({ note }) => note)
    .toSorted((a, b) => a.index - b.index)
    .map(({ asset, value, index }) => ({
      asset: contractFromPair(asset),
      amount: value,
      ...withReceipt(book, index),
    }));

function balances({ money }: AccountState): SharedAccountBalance[] {
  const byAsset = new Map<string, bigint[]>();
  for (const note of money) {
    const asset = contractFromPair(note.asset);
    byAsset.set(asset, [...(byAsset.get(asset) ?? []), note.value]);
  }
  return [...byAsset].map(([asset, values]) => ({
    asset,
    amount: total(values),
    parts: values.length,
    spendableAtOnce: total(largest(values)),
  }));
}

export function viewAccount(
  runtime: Runtime,
  book: Book,
  known: { state: AccountState; address: string; isUpToDate: boolean },
): SharedAccountView {
  const { state } = known;
  return {
    id: viewId(book),
    address: known.address,
    name: book.ownName ?? teamName(book),
    teamName: teamName(book),
    names: Object.fromEntries(peopleOf(book)),
    status: book.status,
    isMember: state.now !== undefined,
    isClosed: isClosed(book),
    isUpToDate: known.isUpToDate,
    oldCopy: oldCopy(book, state),
    team: viewTeam(runtime, book, state.now),
    balances: state.now ? balances(state) : [],
    unreadablePayments: book.unreadable.length,
    unsentInvitations: book.invites.length,
    canExportInvitation: canPackInvitation(book, state.now),
    requests: [...state.requests.values()].map((request) =>
      viewRequest(runtime, book, state, request),
    ),
    deposits: state.now ? deposits(book) : [],
  };
}
