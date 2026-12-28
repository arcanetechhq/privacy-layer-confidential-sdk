import { newBook, type Book, type Runtime } from './book.js';
import { core } from './core.js';
import { SharedAccountError } from './errors.js';
import { welcome } from './invitations.js';
import { itemsOf } from './intake.js';
import { registerAccount, requireMembers, sendInvites } from './members.js';

export type NewAccountIntent = {
  name: string;
  /** Wallet addresses, the own one among them. Each needs a private address. */
  members: readonly string[];
  threshold: number;
  /** Names the whole team sees, by wallet address. */
  names?: Readonly<Record<string, string>>;
};

export async function newAccount(
  runtime: Runtime,
  { name, members, threshold, names = {} }: NewAccountIntent,
): Promise<Book> {
  const entries = await requireMembers(runtime, members);
  const pubs = entries.map(({ pub }) => pub);
  if (!core.inTeam(pubs, runtime.me)) {
    throw new SharedAccountError('bad_team', 'You must be in the team.');
  }
  try {
    const team = core.openTeam(pubs, threshold);
    const account = core.createAccount(team, runtime.pool);
    return {
      ...newBook(account, { team, members }, { name, people: Object.entries(names) }),
      status: 'added',
      unfinished: true,
    };
  } catch (error) {
    throw new SharedAccountError('bad_team', (error as Error).message);
  }
}

/** Registers the address and invites the members. Can be repeated after a failure at any point. */
export async function finishCreation(runtime: Runtime, book: Book): Promise<void> {
  const [first] = book.teams;
  if (!first) {
    return;
  }
  await registerAccount(runtime, book.account);
  const { hash, pubs } = first.team;
  if (!itemsOf(book, hash).some(({ message }) => message.kind === 'welcome')) {
    await welcome(runtime, book);
  }
  book.invites = pubs.map((to) => ({ team: hash, to }));
  delete book.unfinished;
  await sendInvites(runtime, book);
}
