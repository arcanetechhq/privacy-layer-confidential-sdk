import type { Buffer } from 'buffer';
import {
  isUnsent,
  type Book,
  type Item,
  type Runtime,
  type TeamEntry,
} from './book.js';
import { channelOf } from './channels.js';
import { core, samePoint, type OpenTeam, type Pair } from './core.js';
import { SharedAccountError } from './errors.js';
import { itemsOf } from './intake.js';
import { sealInvitation } from './members.js';
import { isIntroduction, type SharedMessage, type Signed } from './messages.js';
import { fitting, sealAll, writeParcel } from './parcel.js';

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

const isOfAuthor = ({ message, from }: Item): boolean =>
  (message.kind === 'request' || message.kind === 'change') &&
  message.author !== undefined &&
  samePoint(from, message.author);

/** The request as its author said it first, and the last answer of each kind from each member. Nobody can fill a file. */
function whatCounts(items: Item[]): Item[] {
  const requests = new Map<string, Item>();
  const answers = new Map<string, Item>();
  const introductions: Item[] = [];
  for (const item of items) {
    const { message, from } = item;
    if (isIntroduction(message)) {
      introductions.push(item);
    } else if (message.kind === 'request' || message.kind === 'change') {
      const id = String(message.request.id);
      const known = requests.get(id);
      if (!known || (isOfAuthor(item) && !isOfAuthor(known))) {
        requests.set(id, item);
      }
    } else {
      answers.set([message.kind, ...from, subjectOf(message)].join(','), item);
    }
  }
  return [...requests.values(), ...answers.values(), ...introductions];
}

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
    const needed = signedOf(whatCounts(items.filter((item) => isNeeded(item))));
    if (needed.length === 0) {
      continue;
    }
    const rest = signedOf(items.filter((item) => isUnsent(item)));
    messages.push(await sealAll(await channelOf(team), fitting([...needed, ...rest])));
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
