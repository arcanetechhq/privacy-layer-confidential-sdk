import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Item, Runtime, TeamEntry } from './book.js';
import { isClosed } from './closing.js';
import {
  core,
  samePoint,
  type FormerTeam,
  type Pair,
  type PlacedNote,
  type PublishedOperation,
  type TeamRecord,
} from './core.js';
import { requestId, type ChangeMessage, type PaymentMessage } from './messages.js';
import { recordNullifier, recordSpenders, scanBook } from './scan.js';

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

function formerTeams(book: Book, scanned: sharedAccount.ScanResult): FormerTeam[] {
  const former = new Map<bigint, FormerTeam>();
  for (const known of book.joined?.history ?? []) {
    former.set(known.team.hash, known);
  }
  const { joined } = book;
  if (joined?.blind !== undefined && joined.index !== undefined) {
    const { now: team, blind, index } = joined;
    former.set(team.hash, { team, blind, index });
  }
  for (const { policy, blind, index } of scanned.records) {
    former.set(policy.hash, { team: core.publicTeam(policy), blind, index });
  }
  const now = scanned.record?.policy.hash;
  return [...former.values()].filter(({ team }) => team.hash !== now);
}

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
      continue;
    }
    requests.set(message.request.id, {
      message,
      author: from,
      teams: new Set([team]),
      status: message.request.id === requestId(message) ? 'open' : 'invalid',
      team: undefined,
      approvals: [],
      confirmations: [],
      declinedBy: [],
    });
  }
  return requests;
}

function addAnswers(book: Book, requests: Map<bigint, RequestState>): void {
  for (const { message, from } of book.items) {
    if (!('request' in message) || typeof message.request !== 'bigint') {
      continue;
    }
    const state = requests.get(message.request);
    if (!state) {
      continue;
    }
    if (message.kind === 'cancel' && samePoint(from, state.author)) {
      state.status = 'cancelled';
    } else
      switch (message.kind) {
        case 'decline': {
          state.declinedBy.push(from);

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
}

const checkedApprovals = new WeakMap<object, Map<bigint, boolean>>();

function isGoodApproval(approval: sharedAccount.Signature, message: bigint): boolean {
  const known = checkedApprovals.get(approval) ?? new Map<bigint, boolean>();
  const good = known.get(message) ?? core.verifyFieldMessage(approval, message);
  known.set(message, good);
  checkedApprovals.set(approval, known);
  return good;
}

/** Valid approvals of different members of the team in force. */
function goodApprovals(
  book: Book,
  state: RequestState,
  now: TeamEntry,
): sharedAccount.Signature[] {
  let message: bigint;
  try {
    message = core.approvalMessage(book.account, state.message.request, now.team);
  } catch {
    return [];
  }
  const good = new Map<string, sharedAccount.Signature>();
  for (const approval of state.approvals) {
    if (isGoodApproval(approval, message) && core.inTeam(now.team.pubs, approval.pub)) {
      good.set(approval.pub.join(','), approval);
    }
  }
  return [...good.values()];
}

function operationOf(
  book: Book,
  { message }: RequestState,
): PublishedOperation | undefined {
  const mark = core.markOf(book.account, message.request.id);
  const place = core.SHARED_SIGNAL.payment;
  return book.operations.find(({ signals }) => signals[place] === mark);
}

/** Somebody who declined and approved later counts as approving. */
function canBeApproved({ team, approvals, declinedBy }: RequestState): boolean {
  if (!team) {
    return true;
  }
  const signers = approvals.map(({ pub }) => pub);
  const left = team.team.pubs.filter(
    (pub) => core.inTeam(signers, pub) || !core.inTeam(declinedBy, pub),
  );
  return BigInt(left.length) >= team.team.threshold;
}

function statusOf(
  runtime: Runtime,
  book: Book,
  request: RequestState,
  record: AccountState['record'],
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
  const outdated =
    message.kind === 'change' &&
    record !== undefined &&
    message.request.record !== core.recordOf(book.account, record);
  if (outdated) {
    return 'outdated';
  }
  return canBeApproved(request) ? 'open' : 'declined';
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
    request.approvals = request.team ? goodApprovals(book, request, request.team) : [];
    request.status = statusOf(runtime, book, request, record);
  }
  return {
    record,
    now,
    change: scanned.change,
    money: [...money.values()],
    history: formerTeams(book, scanned),
    requests,
  };
}
