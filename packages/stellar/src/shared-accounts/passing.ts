import type { Buffer } from 'buffer';
import { viewId, type Book, type Item, type Runtime, type TeamEntry } from './book.js';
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
} from './messages.js';
import { openAll, readParcel, sealAll, writeParcel } from './parcel.js';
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

async function pack(
  runtime: Runtime,
  book: Book,
  isNeeded: (item: Item) => boolean,
  invitedTo: (team: OpenTeam) => Pair[],
): Promise<string> {
  const invitations: Buffer[] = [];
  const messages: Buffer[] = [];
  for (const { team } of book.teams) {
    const signed = itemsOf(book, team.hash)
      .filter((item) => isNeeded(item))
      .flatMap((item) => item.signed ?? []);
    if (signed.length === 0) {
      continue;
    }
    messages.push(await sealAll(await channelOf(team), signed));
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

/** One request with all answers to it, and whatever else the exchange has not taken from this device. */
export const packRequest = (
  runtime: Runtime,
  book: Book,
  requestId: string,
): Promise<string> => {
  const id = BigInt(`0x${requestId}`);
  const invitedTo = (team: OpenTeam) => strangers(runtime, book, team);
  const teams = new Set(
    book.teams
      .filter(({ team }) => invitedTo(team).length > 0)
      .filter(({ team: { hash } }) =>
        itemsOf(book, hash).some(({ message }) => subjectOf(message) === id),
      )
      .map(({ team }) => team.hash),
  );
  return pack(
    runtime,
    book,
    ({ message, ahead, team }) =>
      subjectOf(message) === id ||
      ahead === 'unsent' ||
      (teams.has(team) && isIntroduction(message)),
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
    ({ message, ahead, team }) =>
      ahead === 'unsent' || (team === now.team.hash && isIntroduction(message)),
    ({ pubs }) => pubs.filter((pub) => !samePoint(pub, runtime.me)),
  );

async function introductionIn(
  bodies: readonly Uint8Array[],
  seed: Uint8Array,
): Promise<ReadMessage | undefined> {
  const channel = await openChannel(seed);
  const signed = await Promise.all(bodies.map((body) => openAll(channel, body)));
  const read = await Promise.all(
    signed.flatMap((all) => all ?? []).map((one) => readSigned(channel, one)),
  );
  return read.find((one) => one && isIntroduction(one.message));
}

async function takeInvitations(
  runtime: Runtime,
  books: Book[],
  input: { invitations: Uint8Array[]; messages: Uint8Array[]; snapshot: PoolSnapshot },
): Promise<Book[]> {
  const { invitations, messages, snapshot } = input;
  const found: Book[] = [];
  for (const body of invitations) {
    const book = await openInvitation(runtime, body, snapshot, (seed) =>
      introductionIn(messages, seed),
    );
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
        .findLast((subject) => subject !== undefined);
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
