import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Runtime } from './book.js';
import { core, type FormerTeam, type PublicTeam } from './core.js';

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

/**
 * The teams since this person came back. What was said while they were out is not known to them, so
 * an older request counts only after a member who stayed has brought it to one of these teams.
 * `undefined` when they were never out.
 */
export function teamsSinceReturn(
  { me }: Runtime,
  { joined }: Book,
  { record, records }: sharedAccount.ScanResult,
): ReadonlySet<bigint> | undefined {
  if (!record || !joined || core.inTeam(joined.now.pubs, me)) {
    return undefined;
  }
  const back = joined.index ?? -1;
  return new Set(
    records.filter(({ index }) => index > back).map(({ policy }) => policy.hash),
  );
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
