import { viewId, type Book, type Item, type Runtime } from './book.js';
import { channelOf } from './channels.js';
import { core, fieldHex } from './core.js';
import { SharedAccountError } from './errors.js';
import { takeMessage } from './intake.js';
import { mergeBook, openInvitation } from './invitations.js';
import {
  isIntroduction,
  readSigned,
  type ReadMessage,
  type SharedMessage,
  type Signed,
} from './messages.js';
import { openAll, readParcel } from './parcel.js';
import type { PoolSnapshot } from './ports.js';
import { openChannel } from './secrets.js';
import { subjectOf } from './passing.js';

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
      mergeBook(books, book, runtime.me);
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
