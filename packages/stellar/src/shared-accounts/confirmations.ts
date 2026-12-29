import { Buffer } from 'buffer';
import { hash } from '@stellar/stellar-sdk';
import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, TeamEntry } from './book.js';
import { checkOnce } from './checked-signatures.js';
import { core } from './core.js';
import type { ChangeMessage } from './messages.js';
import type { RequestState } from './state.js';

type PublicTeam = sharedAccount.PublicTeam;

const byOf = (change: ChangeMessage) => {
  const by = change.request.newTeam?.by;
  return by ? { by } : {};
};

/** The change with the secrets of the next team, if this person has them. */
export function openChange(
  book: Book,
  change: ChangeMessage,
): sharedAccount.SharedRequest {
  const { request } = change;
  const team = book.teams.find(
    (known) => known.team.hash === request.newTeam?.hash,
  )?.team;
  return { ...request, ...(team ? { newTeam: { ...team, ...byOf(change) } } : {}) };
}

/** Confirmations are made for the team that approves the change. After the end of the request it may be any earlier one. */
function teamsBefore(
  book: Book,
  { operation, team }: RequestState,
  now: TeamEntry | undefined,
): PublicTeam[] {
  const known = [team?.team, now?.team, book.joined?.now];
  const all = operation ? [...known, ...book.teams.map((entry) => entry.team)] : known;
  return all.filter((entry) => entry !== undefined);
}

/** At most one confirmation of each member of the next team, all valid and all of one record. Anybody in a channel can write anything there. */
export function goodConfirmations(
  book: Book,
  state: RequestState,
  now: TeamEntry | undefined,
): sharedAccount.Confirmation[] {
  const { message, confirmations } = state;
  if (message.kind !== 'change') {
    return [];
  }
  const request = openChange(book, message);
  const teams = teamsBefore(book, state, now);
  // Another member may have repeated the request with something else in it.
  const digest = Buffer.from(hash(Buffer.from(core.toMessage(request)))).toString(
    'hex',
  );
  const isGood = (given: sharedAccount.Confirmation, team: PublicTeam): boolean => {
    return checkOnce(given, `${digest},${team.hash}`, () =>
      core.isConfirmation(book.account, request, team, given),
    );
  };
  // Whoever leaves cannot compute the record. They believe the one most members confirmed, as the core does.
  const byRecord = new Map<bigint, Map<string, sharedAccount.Confirmation>>();
  for (const given of confirmations) {
    const who = given.pub.join(',');
    const same =
      byRecord.get(given.leaf) ?? new Map<string, sharedAccount.Confirmation>();
    if (!same.has(who) && teams.some((team) => isGood(given, team))) {
      byRecord.set(given.leaf, same.set(who, given));
    }
  }
  const [most] = [...byRecord.values()].toSorted((a, b) => b.size - a.size);
  return [...(most?.values() ?? [])];
}
