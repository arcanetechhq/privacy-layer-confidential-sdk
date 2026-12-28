import { Buffer } from 'buffer';
import {
  operationKey,
  type Book,
  type Item,
  type Runtime,
  type TeamEntry,
} from './book.js';
import { core, samePoint, type OpenTeam } from './core.js';
import type {
  ChangeMessage,
  PublishedPayment,
  ReadMessage,
  SharedMessage,
} from './messages.js';
import { openSealed } from './secrets.js';

export const itemsOf = (book: Book, team: bigint): Item[] =>
  book.items.filter((item) => item.team === team);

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

const REPORTS: ReadonlySet<string> = new Set(['operation', 'payments', 'closed']);

/** The last one counts, so the same name may be given again. Others say nothing new the second time. */
const NAMES: ReadonlySet<string> = new Set(['rename', 'people']);

/** Reports are kept signed only until the exchange has them: everybody can read them in the pool. */
function settle(item: Item): void {
  delete item.ahead;
  if (REPORTS.has(item.message.kind)) {
    delete item.signed;
  }
}

/**
 * Takes one message of a member, whatever way it came. `ahead` tells that it did not come from the
 * exchange; when it comes from there too, it is the same message and not a second one.
 */
export async function takeMessage(
  runtime: Runtime,
  book: Book,
  entry: TeamEntry,
  input: { read: ReadMessage; ahead?: Item['ahead'] },
): Promise<Item | undefined> {
  const { read, ahead } = input;
  const { hash, pubs } = entry.team;
  const { message, from, signed } = read;
  if (!core.inTeam(pubs, from)) {
    return undefined;
  }
  const canRepeat = NAMES.has(message.kind) && ahead !== 'told';
  const twin =
    ahead === 'unsent'
      ? undefined
      : itemsOf(book, hash).find(
          (item) =>
            item.signed?.text === signed.text &&
            samePoint(item.from, from) &&
            (!canRepeat || item.ahead !== undefined),
        );
  if (twin) {
    if (!ahead) {
      settle(twin);
    }
    return twin;
  }
  if (message.kind === 'change') {
    await takeChange(runtime, book, message);
  }
  if (isRepeated(book, hash, message)) {
    return undefined;
  }
  const item: Item = { team: hash, from, message, signed, ...(ahead ? { ahead } : {}) };
  if (!ahead) {
    settle(item);
  }
  book.items.push(item);
  return item;
}
