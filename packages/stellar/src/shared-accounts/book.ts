import {
  addressPair,
  core,
  fieldHex,
  hexToField,
  type OpenTeam,
  type Pair,
  type PlacedNote,
  type PublishedNote,
  type PublishedOperation,
  type SharedAccount,
} from './core.js';
import type { CopyMark } from './copy-mark.js';
import type { JoinMessage, SharedMessage, Signed } from './messages.js';
import type { People } from './names.js';
import type { SharedAccountsConfig } from './ports.js';
import type { Receipt } from './receipts.js';

/** A team whose secrets this person holds, with the wallets of its members and the place in its channel. */
export type TeamEntry = { team: OpenTeam; members: readonly string[]; after: number };
export type Item = {
  team: bigint;
  from: Pair;
  message: SharedMessage;
  /** Kept for messages that can go to the others as a file. */
  signed?: Signed;
  /** Known before the exchange has shown it: `unsent` waits until the exchange takes it, `told` was sent or came as a file. */
  ahead?: 'unsent' | 'refused' | 'told';
  /** What this device has found out about the approval or the confirmation in the message. */
  checked?: (readonly [string, boolean])[];
};
/** Somebody to be told about a team, and the exchange has not taken the invitation yet. */
export type Invite = { team: bigint; to: Pair };
export type BookStatus = 'new' | 'added' | 'hidden';

/** Everything one person knows about one account. Whatever people see is computed from it. */
export type Book = {
  account: SharedAccount;
  name: string;
  /** The name this person uses, instead of the name of the team. */
  ownName?: string;
  /** Names of the members, as told in the invitation. */
  people: People;
  status: BookStatus;
  invites: Invite[];
  /** Team changes this person has agreed to in the wallet, with the text they saw there. Signed when everybody has confirmed. */
  agreed?: { request: bigint; text: string }[];
  /** Created here and not yet registered or announced. */
  unfinished?: boolean;
  /** For somebody who joined later: what the inviting member told about the former teams. */
  joined?: JoinMessage['invitation'];
  teams: TeamEntry[];
  items: Item[];
  /** Operations of this account, compared with the leaves of the pool. */
  operations: PublishedOperation[];
  incoming: { note: PlacedNote; published: PublishedNote }[];
  /** Notes from team changes, compared with the leaves of the pool. */
  handed: PlacedNote[];
  /** Nullifiers used by something this person has not seen, for example by the open exit. */
  spent: bigint[];
  /** Nullifiers of money that left without the services. With the first of them the account is closed. */
  exits: bigint[];
  /** Places of payments to the account that can never be spent. */
  unreadable: number[];
  /** Dates and transactions, by place in the pool. */
  receipts: (readonly [number, Receipt])[];
  /** What the last downloaded copy was made from. */
  lastCopy?: CopyMark;
  /** What was already looked at in the pool. */
  seen: { operations: number; teams: number; notes: number };
};

export type Runtime = {
  config: SharedAccountsConfig;
  secret: bigint;
  me: Pair;
  pool: Pair;
  assets: readonly Pair[];
  app: bigint;
  now: () => number;
};

export async function createRuntime(config: SharedAccountsConfig): Promise<Runtime> {
  await core.loadSharedAccounts();
  const secret = hexToField(config.member.secretHex);
  return {
    config,
    secret,
    me: core.publicKey(secret),
    pool: addressPair(config.pool.address),
    assets: config.assets.map((asset) => addressPair(asset)),
    app: BigInt(config.applicationId),
    now: config.now ?? Date.now,
  };
}

export const newBook = (
  account: SharedAccount,
  entry: Omit<TeamEntry, 'after'>,
  {
    name,
    joined,
    people,
  }: { name: unknown; joined?: JoinMessage['invitation']; people: People },
): Book => ({
  account,
  name: plainText(name),
  people,
  status: 'new',
  ...(joined ? { joined } : {}),
  teams: [{ ...entry, after: 0 }],
  invites: [],
  items: [],
  operations: [],
  incoming: [],
  handed: [],
  spent: [],
  exits: [],
  unreadable: [],
  receipts: [],
  seen: { operations: 0, teams: 0, notes: 0 },
});

/** Text back to a book. Accounts and teams are computed again, so a damaged copy is refused. */
export function readBook(text: string): Book {
  const book = core.fromMessage<Book>(text);
  return {
    ...book,
    name: plainText(book.name),
    // Absent in what earlier versions stored.
    invites: (book as Partial<Book>).invites ?? [],
    account: core.readAccount(book.account),
    teams: book.teams.map((entry) => ({
      ...entry,
      team: core.readTeam(entry.team) as OpenTeam,
    })),
  };
}

const VIEW_DOMAIN = 0x53_41_56_49n;

/** Names the account in addresses of pages. The registry shows the number of the account, so it is not used there. */
export const viewId = ({ account }: Pick<Book, 'account'>): string =>
  fieldHex(core.poseidon(VIEW_DOMAIN, account.nk, account.id));

export const operationKey = (operation: PublishedOperation): string =>
  [operation.at, ...operation.signals].join(',');

export function addOperation(book: Book, operation: PublishedOperation): boolean {
  const key = operationKey(operation);
  if (book.operations.some((known) => operationKey(known) === key)) {
    return false;
  }
  book.operations.push(operation);
  book.operations.sort((a, b) => a.at - b.at);
  return true;
}

export function addNote(list: PlacedNote[], note: PlacedNote): boolean {
  if (list.some(({ index }) => index === note.index)) {
    return false;
  }
  list.push(note);
  return true;
}

/** A name. The text form of messages turns `12n` into a number, this turns it back. */
export function plainText(value: unknown): string {
  if (typeof value === 'bigint') {
    return `${value}n`;
  }
  return typeof value === 'string' ? value : '';
}

/** The exchange does not have it, so the others know it only from a file. */
export const isUnsent = ({ ahead }: Item): boolean =>
  ahead === 'unsent' || ahead === 'refused';
