import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book } from './book.js';
import { core, type FormerTeam, type PublicTeam, type TeamRecord } from './core.js';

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

/** Every team that was in force before the present one, in their order, also those this person was not in. */
export function pastTeams(
  { account: { genesis } }: Book,
  record: TeamRecord | null | undefined,
  history: readonly FormerTeam[],
): PublicTeam[] {
  const later = history
    .toSorted((left, right) => left.index - right.index)
    .map(({ team }) => team)
    .filter(({ hash }) => hash !== genesis.hash);
  return record === null ? later : [genesis, ...later];
}
