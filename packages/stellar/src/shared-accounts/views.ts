import {
  viewId,
  type Book,
  type BookStatus,
  type Runtime,
  type TeamEntry,
} from './book.js';
import { isClosed } from './closing.js';
import { oldCopy, type OldCopy } from './copy-mark.js';
import { contractFromPair, samePoint } from './core.js';
import { isIntroduction } from './messages.js';
import { peopleOf, teamName } from './names.js';
import { largest, total } from './note-choice.js';
import { canPackInvitation } from './passing.js';
import { withReceipt, type Receipt } from './receipts.js';
import { viewRequest, type SharedAccountRequest } from './request-view.js';
import type { AccountState } from './state.js';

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
  /** Who told this person about the account: its creator, or the member who proposed the team they joined with. */
  invitedBy?: string;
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

function whoInvited(book: Book, state: AccountState): string | undefined {
  const [known] = book.teams;
  const first = book.items.find(
    ({ message, team }) => isIntroduction(message) && team === known?.team.hash,
  );
  if (!first) {
    return undefined;
  }
  // Somebody could repeat the message of another member or name another one in their own.
  const by =
    first.message.kind === 'join'
      ? first.message.change.request.newTeam?.by
      : undefined;
  const who = first.from;
  if (by && !samePoint(by, who)) {
    return undefined;
  }
  for (const entry of [known, state.now, ...book.teams]) {
    const place = entry?.team.pubs.findIndex((pub) => samePoint(pub, who)) ?? -1;
    if (entry && place !== -1) {
      return entry.members[place];
    }
  }
  return undefined;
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
  const invitedBy = whoInvited(book, state);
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
    ...(invitedBy ? { invitedBy } : {}),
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
