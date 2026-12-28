import { Buffer } from 'buffer';
import {
  operationKey,
  type Book,
  type Item,
  type Runtime,
  type TeamEntry,
} from './book.js';
import { core, samePoint, type OpenTeam } from './core.js';
import { SharedAccountError } from './errors.js';
import { readAll, SharedAccountExchangeError } from './exchange.js';
import {
  openMessage,
  sealMessage,
  type ChangeMessage,
  type PublishedPayment,
  type SharedMessage,
} from './messages.js';
import { channelSeed, openChannel, openSealed, type Channel } from './secrets.js';

const channels = new WeakMap<OpenTeam, Promise<Channel>>();

function channelOf(team: OpenTeam): Promise<Channel> {
  const known = channels.get(team);
  if (known) {
    return known;
  }
  const opened = channelSeed(team.epochSecret).then((seed) => openChannel(seed));
  channels.set(team, opened);
  return opened;
}

export async function post(
  runtime: Runtime,
  entry: TeamEntry,
  message: SharedMessage,
): Promise<void> {
  const channel = await channelOf(entry.team);
  const sealed = await sealMessage(channel, runtime.secret, message);
  try {
    await runtime.config.exchange.append(channel, sealed);
  } catch (error) {
    if (error instanceof SharedAccountExchangeError && error.reason === 'feed_full') {
      throw new SharedAccountError(
        'channel_full',
        'The team has left too many messages today. Try again tomorrow.',
      );
    }
    throw error;
  }
}

/** Secrets of a proposed team, if this person stays in it. They must fit the public form everybody sees. */
async function openProposedTeam(
  runtime: Runtime,
  change: ChangeMessage,
): Promise<OpenTeam | undefined> {
  const proposed = change.request.newTeam;
  const mine = change.sealed.find(({ to }) => samePoint(to, runtime.me));
  if (!proposed || !mine) {
    return undefined;
  }
  const text = await openSealed(
    runtime.config.prover.sharedKey,
    runtime.secret,
    Buffer.from(mine.secrets, 'base64'),
  );
  if (text === undefined) {
    return undefined;
  }
  const secrets = core.fromMessage<{ epochSecret: bigint; viewSk: bigint }>(text);
  const team = core.readTeam({
    ...proposed,
    epochSecret: secrets.epochSecret,
    viewSk: secrets.viewSk,
  });
  return core.inTeam(team.pubs, runtime.me) ? (team as OpenTeam) : undefined;
}

export function addTeam(book: Book, entry: Omit<TeamEntry, 'after'>): void {
  const known = book.teams.some(({ team }) => team.hash === entry.team.hash);
  if (!known && entry.members.length === entry.team.pubs.length) {
    book.teams.push({ ...entry, after: 0 });
  }
}

async function takeChange(
  runtime: Runtime,
  book: Book,
  change: ChangeMessage,
): Promise<void> {
  try {
    const team = await openProposedTeam(runtime, change);
    if (team) {
      addTeam(book, { team, members: change.members });
    }
  } catch {
    // The secrets do not fit the team. This person will not confirm the change, so nobody can use it.
  }
}

const placeOf = ({ note }: PublishedPayment): string => `${note.index},${note.leaf}`;

/** The same operation or payment is often reported by several members. */
function isRepeated(book: Book, team: bigint, message: SharedMessage): boolean {
  const known = itemsOf(book, team).map((item) => item.message);
  if (message.kind === 'operation') {
    const key = operationKey(message.operation);
    return known.some(
      (other) => other.kind === 'operation' && operationKey(other.operation) === key,
    );
  }
  if (message.kind !== 'payments') {
    return false;
  }
  const told = new Set(
    known.flatMap((other) =>
      other.kind === 'payments'
        ? other.payments.map((payment) => placeOf(payment))
        : [],
    ),
  );
  return message.payments.every((payment) => told.has(placeOf(payment)));
}

async function readChannel(
  runtime: Runtime,
  book: Book,
  entry: TeamEntry,
): Promise<void> {
  const channel = await channelOf(entry.team);
  const { hash, pubs } = entry.team;
  entry.after = await readAll(
    (after) => runtime.config.exchange.read(channel, after),
    entry.after,
    async ({ body }) => {
      const read = await openMessage(channel, body);
      if (!read || !core.inTeam(pubs, read.from)) {
        return;
      }
      const { message, from } = read;
      if (message.kind === 'change') {
        await takeChange(runtime, book, message);
      }
      if (message.kind !== 'join' && !isRepeated(book, hash, message)) {
        book.items.push({ team: hash, from, message });
      }
    },
  );
}

/** Reads the channels of all teams of this person, also of those that turn up on the way. */
export async function readChannels(runtime: Runtime, book: Book): Promise<void> {
  for (const entry of book.teams) {
    await readChannel(runtime, book, entry);
  }
}

export const itemsOf = (book: Book, team: bigint): Item[] =>
  book.items.filter((item) => item.team === team);
