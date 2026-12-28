import type { Buffer } from 'buffer';
import {
  isUnsent,
  viewId,
  type Book,
  type Item,
  type Runtime,
  type TeamEntry,
} from './book.js';
import { channelOf } from './channels.js';
import { core, fieldHex, samePoint, type OpenTeam, type Pair } from './core.js';
import { SharedAccountError } from './errors.js';
import { itemsOf, takeMessage } from './intake.js';
import { mergeBook, openInvitation } from './invitations.js';
import { sealInvitation } from './members.js';
import {
  isIntroduction,
  readSigned,
  type ReadMessage,
  type SharedMessage,
  type Signed,
} from './messages.js';
import { fitting, openAll, readParcel, sealAll, writeParcel } from './parcel.js';
import type { PoolSnapshot } from './ports.js';
import { openChannel } from './secrets.js';

/** Which request a message is about. */
export function subjectOf(message: SharedMessage): bigint | undefined {
  switch (message.kind) {
    case 'request':
    case 'change': {
      return message.request.id;
    }
    case 'join': {
      return message.change.request.id;
    }
    case 'approval':
    case 'confirmation':
    case 'decline':
    case 'cancel': {
      return message.request;
    }
    default: {
      return undefined;
    }
  }
}

const introduced = (book: Book, team: bigint): boolean =>
  itemsOf(book, team).some(({ message, signed }) => signed && isIntroduction(message));

/** People who may not know the account yet. The others get nothing they could not read anyway. */
function strangers(runtime: Runtime, book: Book, team: OpenTeam): Pair[] {
  const heard = book.items.map(({ from }) => from);
  return team.pubs.filter(
    (pub) => !samePoint(pub, runtime.me) && !core.inTeam(heard, pub),
  );
}

const signedOf = (items: Item[]): Signed[] =>
  items.flatMap(({ signed }) => signed ?? []);

async function pack(
  runtime: Runtime,
  book: Book,
  /** What the reader needs. The rest is what the exchange has not taken yet, as far as it fits. */
  isNeeded: (item: Item) => boolean,
  invitedTo: (team: OpenTeam) => Pair[],
): Promise<string> {
  const invitations: Buffer[] = [];
  const messages: Buffer[] = [];
  for (const { team } of book.teams) {
    const items = itemsOf(book, team.hash);
    const needed = signedOf(items.filter((item) => isNeeded(item)));
    if (needed.length === 0) {
      continue;
    }
    const rest = signedOf(items.filter((item) => isUnsent(item)));
    messages.push(await sealAll(await channelOf(team), fitting(needed, rest)));
    for (const pub of introduced(book, team.hash) ? invitedTo(team) : []) {
      invitations.push(await sealInvitation(runtime, team, pub));
    }
  }
  if (messages.length === 0) {
    throw new SharedAccountError('nothing_to_pass', 'There is nothing to pass on.');
  }
  return writeParcel([
    ...invitations.map((body) => ({ kind: 'invitation' as const, body })),
    ...messages.map((body) => ({ kind: 'messages' as const, body })),
  ]);
}

/** One request with all answers to it, and whatever else the exchange has not taken for the same teams. */
export const packRequest = (
  runtime: Runtime,
  book: Book,
  requestId: string,
): Promise<string> => {
  const id = BigInt(`0x${requestId}`);
  const invitedTo = (team: OpenTeam) => strangers(runtime, book, team);
  const isAbout = ({ message }: Item) => subjectOf(message) === id;
  // What was not sent to other teams stays out: former members can read it.
  const teams = new Set(
    book.items.filter((item) => isAbout(item)).map(({ team }) => team),
  );
  const isForStrangers = (hash: bigint) =>
    book.teams.some(({ team }) => team.hash === hash && invitedTo(team).length > 0);
  return pack(
    runtime,
    book,
    (item) =>
      teams.has(item.team) &&
      (isAbout(item) || (isIntroduction(item.message) && isForStrangers(item.team))),
    invitedTo,
  );
};

export const canPackInvitation = (book: Book, now: TeamEntry | undefined): boolean =>
  now !== undefined && introduced(book, now.team.hash);

/** What a member of the team in force needs to find the account. */
export const packInvitation = (
  runtime: Runtime,
  book: Book,
  now: TeamEntry,
): Promise<string> =>
  pack(
    runtime,
    book,
    (item) => item.team === now.team.hash && isIntroduction(item.message),
    ({ pubs }) => pubs.filter((pub) => !samePoint(pub, runtime.me)),
  );

/** Anybody can invite anybody, and a signature takes time to check, so only a few are. */
const MOST_INTRODUCTIONS = 3;

function looksLikeIntroduction({ text }: Signed): boolean {
  try {
    return isIntroduction(core.fromMessage<SharedMessage>(text));
  } catch {
    return false;
  }
}

async function introductionIn(
  bodies: readonly Uint8Array[],
  seed: Uint8Array,
): Promise<ReadMessage | undefined> {
  const channel = await openChannel(seed);
  for (const body of bodies) {
    const signed = (await openAll(channel, body)) ?? [];
    const introductions = signed.filter((one) => looksLikeIntroduction(one));
    for (const one of introductions.slice(0, MOST_INTRODUCTIONS)) {
      const read = await readSigned(channel, one);
      if (read) {
        return read;
      }
    }
  }
  return undefined;
}

async function takeInvitations(
  runtime: Runtime,
  books: Book[],
  input: { invitations: Uint8Array[]; messages: Uint8Array[]; snapshot: PoolSnapshot },
): Promise<Book[]> {
  const { invitations, messages, snapshot } = input;
  const found: Book[] = [];
  const tried = new Set<string>();
  for (const body of invitations) {
    const book = await openInvitation(runtime, body, snapshot, async (seed) => {
      const id = seed.toString('hex');
      if (tried.has(id)) {
        return;
      }
      tried.add(id);
      return introductionIn(messages, seed);
    });
    if (book) {
      mergeBook(books, book);
      const known = books.find(({ account }) => account.id === book.account.id);
      found.push(...(known ? [known] : []));
    }
  }
  return found;
}

async function takeMessages(
  runtime: Runtime,
  book: Book,
  bodies: readonly Uint8Array[],
): Promise<Item[]> {
  const items: Item[] = [];
  // A change may bring the next team, and its messages are in the same file.
  for (const entry of book.teams) {
    const channel = await channelOf(entry.team);
    for (const body of bodies) {
      for (const signed of (await openAll(channel, body)) ?? []) {
        const read = await readSigned(channel, signed);
        const item = read
          ? await takeMessage(runtime, book, entry, { read, ahead: 'told' })
          : undefined;
        items.push(...(item ? [item] : []));
      }
    }
  }
  return items;
}

const isKnown = (book: Book, id: bigint): boolean =>
  book.items.some(
    ({ message }) =>
      (message.kind === 'request' || message.kind === 'change') &&
      message.request.id === id,
  );

/** What a file or a link was about, to show it. */
export type OpenedFile = { accountId: string; requestId?: string };

/** The same checks as for messages of the exchange: only who can read a team channel and is in the team is heard. */
export async function unpack(
  runtime: Runtime,
  books: Book[],
  text: string,
  snapshot: PoolSnapshot,
): Promise<{ book: Book; opened: OpenedFile }> {
  const parts = readParcel(text);
  const bodiesOf = (wanted: string) =>
    parts.filter(({ kind }) => kind === wanted).map(({ body }) => body);
  const messages = bodiesOf('messages');
  const invitations = bodiesOf('invitation');
  const invited = await takeInvitations(runtime, books, {
    invitations,
    messages,
    snapshot,
  });
  for (const book of books) {
    const items = await takeMessages(runtime, book, messages);
    if (items.length > 0 || invited.includes(book)) {
      const id = items
        .map(({ message }) => subjectOf(message))
        .findLast((subject) => subject !== undefined && isKnown(book, subject));
      return {
        book,
        opened: {
          accountId: viewId(book),
          ...(id === undefined ? {} : { requestId: fieldHex(id) }),
        },
      };
    }
  }
  throw new SharedAccountError(
    'not_for_you',
    'This file is not for this wallet, or it is damaged.',
  );
}
