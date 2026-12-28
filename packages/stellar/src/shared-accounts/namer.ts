import type { Book, TeamEntry } from './book.js';
import { samePoint, type Pair } from './core.js';
import type { AccountState, RequestState } from './state.js';

type KnownTeam = Pick<TeamEntry, 'members'> & { team: Pick<TeamEntry['team'], 'pubs'> };

const addressOf = (entry: KnownTeam | undefined, pub: Pair): string | undefined => {
  const place = entry?.team.pubs.findIndex((known) => samePoint(known, pub)) ?? -1;
  return entry?.members[place];
};

/** The next team, known also to those who leave. */
const teamToBe = ({ message }: RequestState): KnownTeam[] =>
  message.kind === 'change' && message.request.newTeam
    ? [{ team: message.request.newTeam, members: message.members }]
    : [];

/** People are named by the team in force, or by any other team this person knows. */
export function namer(
  book: Book,
  state: AccountState,
  request: RequestState,
): (pub: Pair) => string | undefined {
  const entries = [state.now, ...book.teams, ...teamToBe(request)];
  return (pub) => {
    const entry = entries.find((known) => addressOf(known, pub) !== undefined);
    return addressOf(entry, pub);
  };
}
