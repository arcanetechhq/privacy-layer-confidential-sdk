import {
  core,
  fieldHex,
  type OpenTeam,
  type PlacedNote,
  type SharedAccount,
  type TeamRecord,
} from '../shared-accounts/core.js';
import type { ExitCopy } from './copy.js';
import { ExitError } from './exit-error.js';
import { partsOf } from './parts.js';
import type { PoolSince } from './pool-history.js';

const RECORD_NULLIFIER = 2;

type Team = { team: OpenTeam; members: readonly string[] };
type Known = {
  account: SharedAccount;
  record: TeamRecord | null;
  money: PlacedNote[];
  teams: Team[];
};

/** The part of `ExitNetwork` that is needed here. */
export type ExitPool = {
  isUsed: (pool: string, nullifier: string) => Promise<boolean>;
  poolSince: (pool: string, from: number) => Promise<PoolSince>;
};

function readKnown({ secrets, recordNullifier }: ExitCopy): Known {
  try {
    const known = core.fromMessage<Known>(secrets);
    const account = core.readAccount(known.account);
    const teams = known.teams.map(({ team, members }) => ({
      team: core.readTeam(team) as OpenTeam,
      members,
    }));
    if (fieldHex(core.recordOf(account, known.record)) === recordNullifier) {
      return { ...known, account, teams };
    }
  } catch {
    // The same answer for a copy with other secrets than its own.
  }
  throw new ExitError('bad_copy', 'The secrets in this copy are damaged.');
}

const spentRecord = ({ signals }: PoolSince['operations'][number]): bigint =>
  signals[RECORD_NULLIFIER] ?? 0n;

/** Each operation uses up the record before it and publishes the next one, so they make a chain. */
function followRecords(
  known: Known,
  { operations }: PoolSince,
): { record: TeamRecord | null } {
  const { account, teams } = known;
  const bySpent = new Map(
    operations.map((operation) => [spentRecord(operation), operation]),
  );
  let { record } = known;
  for (;;) {
    const operation = bySpent.get(core.recordOf(account, record));
    if (!operation) {
      return { record };
    }
    bySpent.delete(spentRecord(operation));
    const [next] = core.scan(
      account,
      teams.map(({ team }) => team),
      [operation],
      { assets: [] },
    ).records;
    if (!next) {
      throw new ExitError(
        'team_changed',
        'The team was changed after this copy was made, so this copy opens nothing any more. Ask a present member for a copy.',
      );
    }
    record = next;
  }
}

/** The node has forgotten a link of the chain. A later record of a team in the copy is still good. */
async function findLater(
  known: Known,
  { operations }: PoolSince,
  isUsed: (nullifier: bigint) => Promise<boolean>,
): Promise<TeamRecord> {
  const { account, teams } = known;
  const { records } = core.scan(
    account,
    teams.map(({ team }) => team),
    operations,
    { assets: [] },
  );
  for (const record of records.toReversed()) {
    if (!(await isUsed(core.recordOf(account, record)))) {
      return record;
    }
  }
  throw new ExitError(
    'copy_too_old',
    'The account was used after this copy was made, and this node no longer keeps what is needed to bring the copy up to date. Try a node with a longer history, or take a newer copy from any present member. If the team was changed meanwhile, only a present member has a good copy.',
  );
}

function moneyNow(
  { account, money, teams }: Known,
  { notes, operations }: PoolSince,
): { money: PlacedNote[]; isWhole: boolean } {
  const incoming = notes.flatMap((published) => {
    try {
      const note = core.openIncomingNote(account, published);
      return note ? [note] : [];
    } catch {
      // Its sender made it wrong, and nobody can spend it.
      return [];
    }
  });
  const handed = [
    ...new Map([...money, ...incoming].map((note) => [note.index, note])).values(),
  ];
  const { change, unread } = core.scan(
    account,
    teams.map(({ team }) => team),
    operations,
    { assets: handed.map(({ asset }) => asset), handed },
  );
  return { money: change, isWhole: unread.length === 0 };
}

export type FreshCopy = {
  copy: ExitCopy;
  /** The node does not tell everything since the copy was made: some money may be missing. */
  mayLackMoney: boolean;
};

/**
 * Brings a copy up to date with what a public node tells about the pool: the record of the team that
 * the pool accepts now, and the money that came or stayed after payments. It needs no service, and it
 * gives nothing to those who have left: the secrets of the next team are not in their copy.
 */
export async function refreshCopy(
  copy: ExitCopy,
  network: ExitPool,
): Promise<FreshCopy> {
  await core.loadSharedAccounts();
  const known = readKnown(copy);
  const { account } = known;
  const isUsed = (nullifier: bigint) =>
    network.isUsed(copy.poolContract, fieldHex(nullifier));
  const since = await network.poolSince(copy.poolContract, copy.poolSize ?? 0);
  const { record: last } = followRecords(known, since);
  const isChainWhole = !(await isUsed(core.recordOf(account, last)));
  const record = isChainWhole ? last : await findLater(known, since, isUsed);
  const found = moneyNow(known, since);
  const hash = record?.policy.hash ?? account.genesis.hash;
  const team = known.teams.find((entry) => entry.team.hash === hash);
  if (!team) {
    throw new ExitError('bad_copy', 'The secrets in this copy are damaged.');
  }
  const all = partsOf({ account, record, money: found.money });
  const used = isChainWhole
    ? all.map(() => false)
    : await Promise.all(
        all.map(({ nullifier }) => network.isUsed(copy.poolContract, nullifier)),
      );
  return {
    copy: {
      ...copy,
      members: [...team.members],
      threshold: Number(team.team.threshold),
      recordNullifier: fieldHex(core.recordOf(account, record)),
      isClosed:
        copy.isClosed === true ||
        since.exits.some((exit) => exit.account === copy.address),
      parts: all.filter((_, place) => !used[place]),
    },
    mayLackMoney: !isChainWhole || !since.isWhole || !found.isWhole,
  };
}
