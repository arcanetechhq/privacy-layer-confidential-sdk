import { Buffer } from 'buffer';
import { newBook, type Book, type Runtime } from './book.js';
import { post } from './channels.js';
import { readableHistory } from './former-teams.js';
import { addTeam } from './intake.js';
import { core, type OpenTeam, type Pair } from './core.js';
import { accountAddress, lookupAll } from './members.js';
import {
  isIntroduction,
  openMessage,
  readEnvelope,
  type JoinMessage,
  type ReadMessage,
  type WelcomeMessage,
} from './messages.js';
import { peopleOf, readPeople } from './names.js';
import { channelSeed, openChannel, openSealed } from './secrets.js';
import type { PoolSnapshot } from './ports.js';

type Joined = NonNullable<Book['joined']>;

async function hasSeed(team: OpenTeam, seed: Buffer): Promise<boolean> {
  const own = await channelSeed(team.epochSecret);
  return own.equals(seed);
}

/** The application computes the account again and reads the registry itself. */
async function openWelcome(
  runtime: Runtime,
  message: WelcomeMessage,
  seed: Buffer,
): Promise<Book | undefined> {
  const { pool } = runtime.config;
  const entry = await pool.lookup(message.address);
  const entries = await lookupAll(runtime, message.members);
  try {
    const { invitation, members, address } = message;
    const account = core.acceptInvitation(
      invitation,
      runtime.me,
      runtime.pool,
      entry,
      entries,
    );
    const team = account.genesis as OpenTeam;
    const isRight =
      (await hasSeed(team, seed)) && (await accountAddress(account)) === address;
    return isRight
      ? newBook(
          account,
          { team, members },
          { name: message.name, people: readPeople(message.people) },
        )
      : undefined;
  } catch {
    return undefined;
  }
}

async function openJoin(
  runtime: Runtime,
  message: JoinMessage,
  seed: Buffer,
  snapshot: PoolSnapshot,
): Promise<Book | undefined> {
  const entry = await runtime.config.pool.lookup(message.address);
  try {
    const { invitation, change, address } = message;
    const { account } = core.acceptJoin(
      invitation,
      runtime.pool,
      entry,
      (index) => snapshot.leaves[index],
    );
    const team = core.readTeam(change.request.newTeam!) as OpenTeam;
    const isRight =
      core.inTeam(team.pubs, runtime.me) &&
      change.members.length === team.pubs.length &&
      (await hasSeed(team, seed)) &&
      (await accountAddress(account)) === address;
    return isRight
      ? newBook(
          account,
          { team, members: change.members },
          {
            name: message.name,
            joined: { ...invitation, history: readableHistory(invitation.history) },
            people: readPeople(message.people),
          },
        )
      : undefined;
  } catch {
    return undefined;
  }
}

/** The first message of a channel says what the account is. */
async function firstMessage(
  runtime: Runtime,
  seed: Buffer,
): Promise<ReadMessage | undefined> {
  const channel = await openChannel(seed);
  let after = 0;
  for (;;) {
    const page = await runtime.config.exchange.read(channel, after);
    for (const { body } of page) {
      const read = await openMessage(channel, body);
      if (read && isIntroduction(read.message)) {
        return read;
      }
    }
    const last = page.at(-1)?.seq ?? after;
    if (last <= after) {
      return undefined;
    }
    after = last;
  }
}

/** Opens one invitation from the feed. `undefined` when it is for somebody else or is not true. */
export async function openInvitation(
  runtime: Runtime,
  body: Uint8Array,
  snapshot: PoolSnapshot,
  /** Finds what the account is, by default in the channel the invitation leads to. */
  first: (seed: Buffer) => Promise<ReadMessage | undefined> = (seed) =>
    firstMessage(runtime, seed),
): Promise<Book | undefined> {
  const { prover, pool } = runtime.config;
  const text = await openSealed(prover.sharedKey, runtime.secret, body);
  const envelope = text === undefined ? undefined : readEnvelope(text);
  if (envelope?.pool !== pool.address) {
    return undefined;
  }
  const seed = Buffer.from(envelope.seed, 'hex');
  const read = await first(seed);
  const message = read?.message;
  if (message?.kind === 'welcome') {
    return openWelcome(runtime, message, seed);
  }
  return message?.kind === 'join'
    ? openJoin(runtime, message, seed, snapshot)
    : undefined;
}

/**
 * An old invitation can be shown again, and it knows less. One that says that this person never left
 * does not replace what is known about their return.
 */
function isLater(found: Joined, known: Joined | undefined, me: Pair): boolean {
  if (!known) {
    return true;
  }
  const wasOut = ({ now }: Joined) => !core.inTeam(now.pubs, me);
  return wasOut(found) === wasOut(known)
    ? (found.index ?? -1) >= (known.index ?? -1)
    : wasOut(found);
}

/** An invitation to an account this person already has, for example after coming back to the team. */
export function mergeBook(books: Book[], found: Book, me: Pair): void {
  const known = books.find(({ account }) => account.id === found.account.id);
  if (!known) {
    books.push(found);
    return;
  }
  for (const { team, members } of found.teams) {
    addTeam(known, { team, members });
  }
  if (found.joined && isLater(found.joined, known.joined, me)) {
    known.joined = found.joined;
  }
}

export async function welcome(runtime: Runtime, book: Book): Promise<void> {
  const [entry] = book.teams;
  const { account } = book;
  const address = await accountAddress(account);
  const invitation = core.invitation(
    account,
    await runtime.config.pool.lookup(address),
    await lookupAll(runtime, entry!.members),
  );
  await post(runtime, book, entry!, {
    kind: 'welcome',
    address,
    invitation,
    members: entry!.members,
    name: book.name,
    people: peopleOf(book),
  });
}
