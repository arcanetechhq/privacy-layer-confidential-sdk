import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Runtime, TeamEntry } from './book.js';
import { post } from './channels.js';
import { openChange } from './confirmations.js';
import {
  core,
  samePoint,
  type OpenTeam,
  type RegistryEntry,
  type SharedRequest,
} from './core.js';
import { accountAddress, lookupAll, requireMembers, sendInvites } from './members.js';
import { requestId, type ChangeMessage, type JoinMessage } from './messages.js';
import { peopleOf, teamName, type People } from './names.js';
import type { PoolSnapshot } from './ports.js';
import { SharedAccountError } from './errors.js';
import { newDeadline } from './requests.js';
import { sealFor } from './secrets.js';
import type { AccountState, RequestState } from './state.js';

export type TeamChangeIntent = {
  members: readonly string[];
  threshold: number;
  expiresAt: number;
  /** Names the whole team sees, by wallet address. */
  names?: Readonly<Record<string, string>>;
};

type InForce = AccountState & {
  record: sharedAccount.TeamRecord | null;
  now: TeamEntry;
};

function requireInForce(state: AccountState): InForce {
  const { record, now } = state;
  if (record === undefined || !now) {
    throw new SharedAccountError('not_in_team', 'You are not in the team in force.');
  }
  return { ...state, record, now };
}

function preparedTeam(
  runtime: Runtime,
  book: Book,
  state: InForce,
  intent: TeamChangeIntent & { entries: readonly RegistryEntry[] },
): OpenTeam {
  try {
    return core.readTeam(
      core.prepareTeam(
        runtime.secret,
        book.account,
        core.recordOf(book.account, state.record),
        intent.entries.map(({ pub }) => pub),
        intent.threshold,
      ),
    ) as OpenTeam;
  } catch (error) {
    throw new SharedAccountError('bad_team', (error as Error).message);
  }
}

async function sealedSecrets(
  runtime: Runtime,
  team: OpenTeam,
  staying: readonly RegistryEntry[],
): Promise<ChangeMessage['sealed']> {
  const { epochSecret, viewSk } = team;
  const text = core.toMessage({ epochSecret, viewSk });
  return Promise.all(
    staying.map(async ({ pub }) => {
      const sealed = await sealFor(runtime.config.prover.sharedKey, pub, text);
      return { to: pub, secrets: sealed.toString('base64') };
    }),
  );
}

const joinMessage = async (
  book: Book,
  state: InForce,
  names: People,
): Promise<Omit<JoinMessage, 'change'>> => ({
  kind: 'join',
  address: await accountAddress(book.account),
  invitation: core.joinInvitation(book.account, state.record, state.history),
  name: teamName(book),
  people: [...peopleOf(book), ...names],
});

async function membersToBe(
  runtime: Runtime,
  members: readonly string[],
): Promise<RegistryEntry[]> {
  const entries = await requireMembers(runtime, members);
  if (!entries.some(({ pub }) => samePoint(pub, runtime.me))) {
    throw new SharedAccountError(
      'bad_team',
      'Somebody who stays has to prepare the change.',
    );
  }
  return entries;
}

async function tellNewcomers(
  runtime: Runtime,
  book: Book,
  next: TeamEntry,
  join: JoinMessage,
): Promise<void> {
  await post(runtime, book, next, join);
  const { request } = join.change;
  const newTeam = core.publicTeam(next.team);
  await post(runtime, book, next, {
    ...join.change,
    request: { ...request, newTeam },
  });
}

/** Newcomers get everything in the channel of the next team. Those who leave get the public form in the present one. */
export async function proposeTeam(
  runtime: Runtime,
  book: Book,
  known: AccountState,
  intent: TeamChangeIntent & {
    /** Called before anything leaves the device. */
    ask: (change: ChangeMessage) => Promise<void>;
  },
): Promise<bigint> {
  const state = requireInForce(known);
  const entries = await membersToBe(runtime, intent.members);
  const team = preparedTeam(runtime, book, state, { ...intent, entries });
  const deadline = newDeadline(runtime, intent.expiresAt);
  const request = core.readRequest({
    ...core.createRequest({
      newTeam: team,
      record: core.recordOf(book.account, state.record),
      money: state.change,
    }),
    id: requestId(deadline),
  });
  const { members } = intent;
  const names = Object.entries(intent.names ?? {});
  const isIn = ({ pub }: RegistryEntry) => core.inTeam(state.now.team.pubs, pub);
  const publicChange: ChangeMessage = {
    kind: 'change',
    ...deadline,
    request: { ...request, newTeam: core.publicTeam(team) },
    members,
    sealed: await sealedSecrets(
      runtime,
      team,
      entries.filter((entry) => isIn(entry)),
    ),
  };
  await intent.ask(publicChange);
  const newcomers = entries.filter((entry) => !isIn(entry));
  if (newcomers.length > 0) {
    const change = { ...publicChange, request };
    const join = { ...(await joinMessage(book, state, names)), change };
    await tellNewcomers(runtime, book, { team, members, after: 0 }, join);
  }
  await post(runtime, book, state.now, publicChange);
  if (names.length > 0) {
    await post(runtime, book, state.now, { kind: 'people', people: names });
  }
  book.invites.push(...newcomers.map(({ pub }) => ({ team: team.hash, to: pub })));
  await sendInvites(runtime, book);
  return request.id;
}

const nextEntry = (book: Book, change: ChangeMessage): TeamEntry | undefined =>
  book.teams.find(({ team }) => team.hash === change.request.newTeam?.hash);

/** The change with everything this person has: the secrets if they stay, and all confirmations so far. */
export function fullChange(
  book: Book,
  state: RequestState,
  change: ChangeMessage,
): SharedRequest {
  return { ...openChange(book, change), confirmations: state.confirmations };
}

async function changeContext(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  input: { change: ChangeMessage; snapshot: PoolSnapshot },
): Promise<sharedAccount.ChangeContext> {
  const now = state.now?.team ?? book.joined?.now;
  if (!now) {
    throw new SharedAccountError('not_in_team', 'You are not in the team in force.');
  }
  return {
    now,
    entries: await lookupAll(runtime, input.change.members),
    view: {
      record: state.record,
      money: state.now ? state.change : [],
      history: state.history,
      leafAt: (index) => input.snapshot.leaves[index],
    },
  };
}

type ChangeInput = {
  request: RequestState;
  change: ChangeMessage;
  snapshot: PoolSnapshot;
};

/** "I have the secrets of the next team." Everybody who will be in it says so before anybody approves. */
export async function confirmChange(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  input: ChangeInput,
): Promise<void> {
  const next = nextEntry(book, input.change);
  if (!next) {
    throw new SharedAccountError(
      'not_in_team',
      'Only members of the next team confirm it.',
    );
  }
  // The wallets of the request are compared with the registry, so the invitation must name the same.
  if (next.members.join(',') !== input.change.members.join(',')) {
    throw new SharedAccountError('bad_team', 'The invitation names other wallets.');
  }
  const confirmation = core.confirmTeam(
    book.account,
    fullChange(book, input.request, input.change),
    runtime.secret,
    await changeContext(runtime, book, state, input),
  );
  await post(runtime, book, state.now ?? next, {
    kind: 'confirmation',
    request: input.change.request.id,
    confirmation,
  });
}

export async function approveChange(
  runtime: Runtime,
  book: Book,
  state: AccountState,
  input: ChangeInput,
): Promise<{ warnings: string[]; approve: () => sharedAccount.Signature }> {
  const full = fullChange(book, input.request, input.change);
  return core.checkTeamChange(
    book.account,
    core.requestFor(full, runtime.me),
    runtime.secret,
    await changeContext(runtime, book, state, input),
  );
}
