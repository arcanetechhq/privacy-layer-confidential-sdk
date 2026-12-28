import type { Book, Item, Runtime, TeamEntry } from './book.js';
import type { OpenTeam } from './core.js';
import { readAll, SharedAccountExchangeError } from './exchange.js';
import { takeMessage } from './intake.js';
import {
  openMessage,
  readSigned,
  sealSigned,
  signMessage,
  type SharedMessage,
  type Signed,
} from './messages.js';
import { channelSeed, openChannel, type Channel } from './secrets.js';

const channels = new WeakMap<OpenTeam, Promise<Channel>>();

export function channelOf(team: OpenTeam): Promise<Channel> {
  const known = channels.get(team);
  if (known) {
    return known;
  }
  const opened = channelSeed(team.epochSecret).then((seed) => openChannel(seed));
  channels.set(team, opened);
  return opened;
}

/** `refused`: this very message will never be taken, others may be. `closed`: nothing is taken now. */
type Outcome = 'taken' | 'refused' | 'closed';
const REFUSED_FOREVER = new Set([400, 413]);

/** The exchange may be full or down. That stops nobody: the message stays here and can go as a file. */
export async function whenOpen(work: () => Promise<void>): Promise<Outcome> {
  try {
    await work();
    return 'taken';
  } catch (error) {
    if (error instanceof SharedAccountExchangeError) {
      return REFUSED_FOREVER.has(error.httpStatus) ? 'refused' : 'closed';
    }
    throw error;
  }
}

async function append(
  runtime: Runtime,
  channel: Channel,
  signed: Signed,
): Promise<Outcome> {
  const sealed = await sealSigned(channel, signed);
  return whenOpen(() => runtime.config.exchange.append(channel, sealed));
}

/** Says something to one team. The own device knows it at once, the others when the exchange or a file brings it. */
export async function post(
  runtime: Runtime,
  book: Book,
  entry: TeamEntry,
  message: SharedMessage,
): Promise<void> {
  const channel = await channelOf(entry.team);
  const signed = await signMessage(channel, runtime.secret, message);
  const read = await readSigned(channel, signed);
  const item = read
    ? await takeMessage(runtime, book, entry, { read, ahead: 'unsent' })
    : undefined;
  const outcome = await append(runtime, channel, signed);
  if (item && outcome === 'taken') {
    item.ahead = 'told';
  }
}

const isUnsent = ({ ahead, signed }: Item): boolean =>
  ahead === 'unsent' && signed !== undefined;

/** Tries again what the exchange has not taken, in the same order. */
export async function sendAgain(runtime: Runtime, book: Book): Promise<void> {
  for (const item of book.items.filter((known) => isUnsent(known))) {
    const entry = book.teams.find(({ team }) => team.hash === item.team);
    if (!entry || !item.signed) {
      continue;
    }
    const outcome = await append(runtime, await channelOf(entry.team), item.signed);
    if (outcome === 'closed') {
      return;
    }
    if (outcome === 'taken') {
      item.ahead = 'told';
    }
  }
}

async function readChannel(
  runtime: Runtime,
  book: Book,
  entry: TeamEntry,
): Promise<void> {
  const channel = await channelOf(entry.team);
  entry.after = await readAll(
    (after) => runtime.config.exchange.read(channel, after),
    entry.after,
    async ({ seq, body }) => {
      const read = await openMessage(channel, body);
      if (read) {
        await takeMessage(runtime, book, entry, { read });
      }
      // At once: a page that fails later must not bring the same messages again.
      entry.after = seq;
    },
  );
}

/** Reads the channels of all teams of this person, also of those that turn up on the way. */
export async function readChannels(runtime: Runtime, book: Book): Promise<void> {
  for (const entry of book.teams) {
    await readChannel(runtime, book, entry);
  }
}
