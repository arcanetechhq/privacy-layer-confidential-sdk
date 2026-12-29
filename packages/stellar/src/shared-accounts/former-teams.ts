import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Runtime } from './book.js';
import { core, type FormerTeam, type PublicTeam, type TeamRecord } from './core.js';
import { recordNullifier } from './scan.js';

export function formerTeams(
  book: Book,
  scanned: sharedAccount.ScanResult,
): FormerTeam[] {
  const former = new Map<bigint, FormerTeam>();
  for (const known of book.joined?.history ?? []) {
    former.set(known.team.hash, known);
  }
  const { joined } = book;
  if (joined?.blind !== undefined && joined.index !== undefined) {
    const { now: team, blind, index } = joined;
    former.set(team.hash, { team, blind, index });
  }
  for (const { policy, blind, index } of scanned.records) {
    former.set(policy.hash, { team: core.publicTeam(policy), blind, index });
  }
  const now = scanned.record?.policy.hash;
  return [...former.values()].filter(({ team }) => team.hash !== now);
}

/** The teams of this person that were in force before the present one, in their order. The pool proves them. */
export function pastTeams(
  { account: { genesis } }: Book,
  { record, records }: sharedAccount.ScanResult,
): PublicTeam[] {
  const teams = new Map<bigint, PublicTeam>([[genesis.hash, genesis]]);
  for (const { policy } of records) {
    teams.set(policy.hash, policy);
  }
  if (record !== undefined) {
    teams.delete(record?.policy.hash ?? genesis.hash);
  }
  return [...teams.values()];
}

/** An operation writes the record of the team after two other notes. */
const RECORD_PLACE = 2;

/** The record this one replaced. A member may report an operation falsely, so all that is known must agree. */
function replacedBy({ operations }: Book, { index }: TeamRecord): bigint | undefined {
  const told = operations
    .filter(({ at }) => at + RECORD_PLACE === index)
    .map((operation) => recordNullifier(operation));
  return new Set(told).size === 1 ? told[0] : undefined;
}

/**
 * The teams since this person joined or came back. What was said while they were out is not known to
 * them, so an older request counts only after its author has said it again. `undefined` when they were
 * never out: every record is followed back to the one it replaced, and no invitation says otherwise.
 */
export function teamsSinceReturn(
  { me }: Pick<Runtime, 'me'>,
  book: Book,
  { record: present, records }: sharedAccount.ScanResult,
): ReadonlySet<bigint> | undefined {
  if (!present) {
    return undefined;
  }
  const { account, joined } = book;
  const own = new Map(
    records.map((record) => [core.recordOf(account, record), record]),
  );
  const since = new Set<bigint>();
  let record: TeamRecord | undefined = present;
  let replaced: bigint | undefined;
  while (record) {
    since.add(record.policy.hash);
    replaced = replacedBy(book, record);
    record = replaced === undefined ? undefined : own.get(replaced);
  }
  const wasAlwaysIn =
    replaced === core.recordOf(account) &&
    core.inTeam(account.genesis.pubs, me) &&
    (!joined || core.inTeam(joined.now.pubs, me));
  return wasAlwaysIn ? undefined : since;
}

/** What an inviting member told about former teams is used only when it can be read. */
export const readableHistory = (history: unknown): FormerTeam[] =>
  (Array.isArray(history) ? (history as FormerTeam[]) : []).filter((entry) => {
    try {
      core.readTeam(core.publicTeam(entry.team));
      return typeof entry.blind === 'bigint' && Number.isSafeInteger(entry.index);
    } catch {
      return false;
    }
  });
